create table public.wallet_installations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  secret_hash text not null,
  enabled boolean not null default true,
  last_event_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wallet_installations_user_key unique (user_id)
);

create trigger wallet_installations_set_updated_at
before update on public.wallet_installations
for each row execute function public.set_updated_at();

create table public.wallet_events (
  id uuid primary key default gen_random_uuid(),
  installation_id uuid not null references public.wallet_installations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  event_key text not null,
  amount numeric(18, 4) not null check (amount >= 0),
  currency text,
  merchant text,
  card_label text,
  occurred_at timestamptz not null,
  latitude double precision,
  longitude double precision,
  network_ip text,
  network_ssid text,
  device_locked boolean,
  shortcut_version integer,
  matched_transaction_id uuid references public.transactions(id) on delete set null,
  metadata jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  constraint wallet_events_installation_event_key unique (installation_id, event_key),
  constraint wallet_events_currency_check check (currency is null or currency ~ '^[A-Z]{3}$'),
  constraint wallet_events_latitude_check check (latitude is null or latitude between -90 and 90),
  constraint wallet_events_longitude_check check (longitude is null or longitude between -180 and 180)
);

create index wallet_events_user_occurred_idx
on public.wallet_events(user_id, occurred_at desc);

alter table public.wallet_installations enable row level security;
alter table public.wallet_events enable row level security;

create policy "wallet installations select own"
on public.wallet_installations for select to authenticated
using (user_id = (select auth.uid()));

create policy "wallet events select own"
on public.wallet_events for select to authenticated
using (user_id = (select auth.uid()));

revoke all on public.wallet_installations, public.wallet_events from anon, authenticated;
grant select on public.wallet_installations, public.wallet_events to authenticated;
grant all on public.wallet_installations, public.wallet_events to service_role;
