alter table public.plaid_items
add column needs_update boolean not null default false,
add column item_error_code text,
add column item_error_message text,
add column item_error_at timestamptz,
add column last_webhook_at timestamptz,
add column sync_lock_token uuid,
add column sync_lock_expires_at timestamptz,
add constraint plaid_items_sync_lock_pair_check check (
  (sync_lock_token is null and sync_lock_expires_at is null)
  or (sync_lock_token is not null and sync_lock_expires_at is not null)
);

create index plaid_items_needs_update_idx
on public.plaid_items(user_id)
where needs_update is true;

create table public.plaid_webhook_events (
  id uuid primary key default gen_random_uuid(),
  plaid_item_id uuid references public.plaid_items(id) on delete cascade,
  external_item_id text,
  webhook_type text not null,
  webhook_code text not null,
  event_key text not null,
  body_sha256 text not null,
  payload jsonb not null,
  status text not null default 'pending',
  attempts integer not null default 0,
  available_at timestamptz not null default now(),
  lock_token uuid,
  locked_at timestamptz,
  processed_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plaid_webhook_events_event_key_key unique (event_key),
  constraint plaid_webhook_events_event_key_check check (
    event_key ~ '^[0-9a-f]{64}$'
  ),
  constraint plaid_webhook_events_body_sha256_check check (
    body_sha256 ~ '^[0-9a-f]{64}$'
  ),
  constraint plaid_webhook_events_status_check check (
    status in ('pending', 'processing', 'processed', 'failed', 'ignored')
  ),
  constraint plaid_webhook_events_attempts_check check (attempts >= 0),
  constraint plaid_webhook_events_lock_pair_check check (
    (lock_token is null and locked_at is null)
    or (lock_token is not null and locked_at is not null)
  )
);

create index plaid_webhook_events_drain_idx
on public.plaid_webhook_events(status, available_at, created_at)
where status in ('pending', 'failed', 'processing');

create index plaid_webhook_events_item_idx
on public.plaid_webhook_events(plaid_item_id, created_at desc);

create trigger plaid_webhook_events_set_updated_at
before update on public.plaid_webhook_events
for each row
execute function public.set_updated_at();

alter table public.plaid_webhook_events enable row level security;

revoke all on table public.plaid_webhook_events from anon, authenticated;
grant all on table public.plaid_webhook_events to service_role;
