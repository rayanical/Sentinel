create table public.proactive_investigation_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  transaction_id uuid not null references public.transactions(id) on delete cascade,
  investigation_id uuid references public.investigations(id) on delete set null,
  status text not null default 'queued',
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  delivered_at timestamptz,
  result_message text,
  failure_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint proactive_investigation_jobs_transaction_key unique (transaction_id),
  constraint proactive_investigation_jobs_status_check
    check (status in ('queued', 'running', 'completed', 'failed')),
  constraint proactive_investigation_jobs_attempts_check check (attempts >= 0),
  constraint proactive_investigation_jobs_lease_pair_check check (
    (lease_token is null and lease_expires_at is null) or
    (lease_token is not null and lease_expires_at is not null)
  )
);

create index proactive_investigation_jobs_drain_idx
  on public.proactive_investigation_jobs(status, available_at, created_at);

create trigger proactive_investigation_jobs_set_updated_at
before update on public.proactive_investigation_jobs
for each row execute function public.set_updated_at();

alter table public.proactive_investigation_jobs enable row level security;
revoke all on table public.proactive_investigation_jobs from anon, authenticated;
grant all on table public.proactive_investigation_jobs to service_role;

create or replace function public.claim_proactive_investigation_job(
  p_job_id uuid,
  p_lease_token uuid,
  p_lease_expires_at timestamptz
)
returns setof public.proactive_investigation_jobs
language sql
security definer
set search_path = public
as $$
  update public.proactive_investigation_jobs
  set status = 'running',
      attempts = attempts + 1,
      lease_token = p_lease_token,
      lease_expires_at = p_lease_expires_at,
      started_at = coalesce(started_at, now()),
      failure_code = null
  where id = p_job_id
    and attempts < 3
    and available_at <= now()
    and (
      status in ('queued', 'failed') or
      (status = 'running' and lease_expires_at < now())
    )
  returning *;
$$;

revoke all on function public.claim_proactive_investigation_job(uuid, uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_proactive_investigation_job(uuid, uuid, timestamptz)
  to service_role;
