create table public.proactive_investigation_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  cursor_start_key text not null,
  sync_key text not null,
  status text not null default 'staging',
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  delivered_at timestamptz,
  delivery_status text not null default 'pending',
  result_message text,
  notification_decision jsonb,
  eve_session_state jsonb,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint proactive_investigation_batches_item_sync_key unique (plaid_item_id, sync_key),
  constraint proactive_investigation_batches_status_check
    check (status in ('staging', 'queued', 'running', 'failed', 'awaiting_delivery', 'completed', 'superseded')),
  constraint proactive_investigation_batches_delivery_check
    check (delivery_status in ('pending', 'delivered', 'suppressed')),
  constraint proactive_investigation_batches_attempts_check check (attempts >= 0),
  constraint proactive_investigation_batches_lease_pair_check check (
    (lease_token is null and lease_expires_at is null) or
    (lease_token is not null and lease_expires_at is not null)
  )
);

create table public.proactive_investigation_batch_items (
  batch_id uuid not null references public.proactive_investigation_batches(id) on delete cascade,
  plaid_transaction_id text not null,
  transaction_id uuid references public.transactions(id) on delete set null,
  lineage_key text,
  fingerprint text,
  change_type text not null,
  status text not null default 'staging',
  transaction_snapshot jsonb,
  investigation_id uuid references public.investigations(id) on delete set null,
  finding jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (batch_id, plaid_transaction_id),
  constraint proactive_investigation_batch_items_change_check
    check (change_type in ('added', 'meaningfully_modified', 'legacy')),
  constraint proactive_investigation_batch_items_status_check
    check (status in ('staging', 'queued', 'investigating', 'triaged', 'completed', 'legacy')),
  constraint proactive_investigation_batch_items_result_check
    check (finding is null or investigation_id is null)
);

create unique index proactive_investigation_batch_items_case_idx
  on public.proactive_investigation_batch_items(investigation_id)
  where investigation_id is not null;
create index proactive_investigation_batches_drain_idx
  on public.proactive_investigation_batches(status, available_at, created_at);
create index proactive_investigation_batches_user_created_idx
  on public.proactive_investigation_batches(user_id, created_at desc);
create index proactive_investigation_batch_items_status_idx
  on public.proactive_investigation_batch_items(batch_id, status);
create index proactive_investigation_batch_items_transaction_idx
  on public.proactive_investigation_batch_items(transaction_id, batch_id desc);
create index proactive_investigation_batch_items_lineage_idx
  on public.proactive_investigation_batch_items(lineage_key, created_at desc)
  where lineage_key is not null;

create trigger proactive_investigation_batches_set_updated_at
before update on public.proactive_investigation_batches
for each row execute function public.set_updated_at();

create trigger proactive_investigation_batch_items_set_updated_at
before update on public.proactive_investigation_batch_items
for each row execute function public.set_updated_at();

alter table public.proactive_investigation_batches enable row level security;
alter table public.proactive_investigation_batch_items enable row level security;
revoke all on table public.proactive_investigation_batches from anon, authenticated;
revoke all on table public.proactive_investigation_batch_items from anon, authenticated;
grant all on table public.proactive_investigation_batches to service_role;
grant all on table public.proactive_investigation_batch_items to service_role;

-- Preserve old delivered/suppressed alert context as one-item legacy batches.
insert into public.proactive_investigation_batches (
  id,
  user_id,
  plaid_item_id,
  cursor_start_key,
  sync_key,
  status,
  attempts,
  available_at,
  started_at,
  completed_at,
  delivered_at,
  delivery_status,
  result_message,
  notification_decision,
  failure_code,
  created_at,
  updated_at
)
select
  jobs.id,
  jobs.user_id,
  jobs.plaid_item_id,
  'legacy:' || jobs.id::text,
  'legacy:' || jobs.id::text,
  'completed',
  jobs.attempts,
  jobs.available_at,
  jobs.started_at,
  coalesce(jobs.completed_at, jobs.created_at),
  jobs.delivered_at,
  jobs.delivery_status,
  jobs.result_message,
  case
    when jobs.delivered_at is not null and jobs.investigation_id is not null then
      jsonb_build_object(
        'kind', 'notify',
        'message', coalesce(jobs.result_message, ''),
        'investigationIds', jsonb_build_array(jobs.investigation_id),
        'rationale', 'Previously delivered single-transaction alert'
      )
    else
      jsonb_build_object(
        'kind', 'suppress',
        'rationale', 'Legacy single-transaction job was not delivered'
      )
  end,
  jobs.failure_code,
  jobs.created_at,
  jobs.updated_at
from public.proactive_investigation_jobs as jobs;

insert into public.proactive_investigation_batch_items (
  batch_id,
  plaid_transaction_id,
  transaction_id,
  lineage_key,
  change_type,
  status,
  transaction_snapshot,
  investigation_id
)
select
  jobs.id,
  transactions.plaid_transaction_id,
  jobs.transaction_id,
  coalesce(
    nullif(transactions.metadata->>'pendingTransactionId', ''),
    transactions.plaid_transaction_id
  ),
  'legacy',
  'legacy',
  investigations.metadata->'case'->'transactionSnapshot',
  jobs.investigation_id
from public.proactive_investigation_jobs as jobs
join public.transactions as transactions on transactions.id = jobs.transaction_id
left join public.investigations as investigations
  on investigations.id = jobs.investigation_id
 and investigations.user_id = jobs.user_id;

create or replace function public.claim_proactive_investigation_batch(
  p_batch_id uuid,
  p_lease_token uuid,
  p_lease_expires_at timestamptz
)
returns setof public.proactive_investigation_batches
language sql
security definer
set search_path = public
as $$
  update public.proactive_investigation_batches as batches
  set status = 'running',
      attempts = attempts + 1,
      lease_token = p_lease_token,
      lease_expires_at = p_lease_expires_at,
      started_at = coalesce(started_at, now()),
      failure_code = null
  where id = p_batch_id
    and attempts < 3
    and available_at <= now()
    and (
      status in ('queued', 'failed', 'awaiting_delivery') or
      (status = 'running' and lease_expires_at < now())
    )
  returning batches.*;
$$;

revoke all on function public.claim_proactive_investigation_batch(uuid, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_proactive_investigation_batch(uuid, uuid, timestamptz)
  to service_role;

drop function public.claim_proactive_investigation_job(uuid, uuid, timestamptz);
drop table public.proactive_investigation_jobs;
