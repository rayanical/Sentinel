create table public.telegram_webhook_updates (
  update_id bigint primary key,
  received_at timestamptz not null default now()
);

alter table public.telegram_webhook_updates enable row level security;
revoke all on public.telegram_webhook_updates from anon, authenticated;
grant all on public.telegram_webhook_updates to service_role;

comment on table public.telegram_webhook_updates is
  'At-most-once claims for Telegram webhook updates. Telegram retries while a response is pending.';
