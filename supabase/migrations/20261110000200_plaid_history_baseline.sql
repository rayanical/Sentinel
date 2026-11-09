alter table public.plaid_items
  add column history_baseline_completed_at timestamptz;

update public.plaid_items i set history_baseline_completed_at = coalesce(i.transactions_last_synced_at, now())
where exists (
  select 1 from public.plaid_webhook_events e
  where e.plaid_item_id = i.id and e.status = 'processed'
    and e.webhook_code = 'SYNC_UPDATES_AVAILABLE'
    and e.payload->'historical_update_complete' = 'true'::jsonb
);

create table public.plaid_baseline_candidates (
  user_id uuid not null references auth.users(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  plaid_transaction_id text not null,
  lineage_key text not null,
  fingerprint text not null,
  change_type text not null check (change_type in ('added', 'meaningfully_modified')),
  timing text not null check (timing in ('before_connection', 'after_connection', 'same_day_uncertain')),
  created_at timestamptz not null default now(),
  primary key (plaid_item_id, plaid_transaction_id)
);
alter table public.plaid_baseline_candidates enable row level security;
grant all on public.plaid_baseline_candidates to service_role;
