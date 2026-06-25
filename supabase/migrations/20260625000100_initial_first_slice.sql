create extension if not exists pgcrypto with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  locale text,
  timezone text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_set_updated_at
before update on public.profiles
for each row
execute function public.set_updated_at();

create table public.telegram_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  telegram_chat_id bigint,
  telegram_user_id bigint,
  link_code_hash text,
  link_code_expires_at timestamptz,
  username text,
  first_name text,
  last_name text,
  metadata jsonb not null default '{}'::jsonb,
  linked_at timestamptz not null default now(),
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint telegram_links_has_code_or_chat_check check (
    link_code_hash is not null or telegram_chat_id is not null
  )
);

create unique index telegram_links_one_active_per_user_idx
on public.telegram_links(user_id)
where revoked_at is null;

create unique index telegram_links_chat_id_key
on public.telegram_links(telegram_chat_id)
where telegram_chat_id is not null;

create unique index telegram_links_code_hash_key
on public.telegram_links(link_code_hash)
where link_code_hash is not null;

create index telegram_links_code_expires_at_idx on public.telegram_links(link_code_expires_at)
where link_code_hash is not null;

create index telegram_links_user_id_idx on public.telegram_links(user_id);

create trigger telegram_links_set_updated_at
before update on public.telegram_links
for each row
execute function public.set_updated_at();

create table public.plaid_items (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id text not null,
  institution_id text,
  institution_name text,
  status text not null default 'active',
  sync_cursor text,
  transactions_last_synced_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plaid_items_plaid_item_id_key unique (plaid_item_id),
  constraint plaid_items_status_check check (status in ('active', 'error', 'revoked'))
);

create index plaid_items_user_id_idx on public.plaid_items(user_id);
create index plaid_items_sync_cursor_idx on public.plaid_items(sync_cursor)
where sync_cursor is not null;
create unique index plaid_items_id_user_id_key on public.plaid_items(id, user_id);

create trigger plaid_items_set_updated_at
before update on public.plaid_items
for each row
execute function public.set_updated_at();

create table public.plaid_item_secrets (
  plaid_item_id uuid primary key references public.plaid_items(id) on delete cascade,
  access_token text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger plaid_item_secrets_set_updated_at
before update on public.plaid_item_secrets
for each row
execute function public.set_updated_at();

create table public.plaid_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  plaid_account_id text not null,
  name text not null,
  official_name text,
  mask text,
  type text not null,
  subtype text,
  iso_currency_code text,
  unofficial_currency_code text,
  balances jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint plaid_accounts_plaid_account_id_key unique (plaid_account_id),
  constraint plaid_accounts_item_account_key unique (plaid_item_id, plaid_account_id),
  constraint plaid_accounts_item_user_fk foreign key (plaid_item_id, user_id)
    references public.plaid_items(id, user_id) on delete cascade
);

create unique index plaid_accounts_id_user_id_key on public.plaid_accounts(id, user_id);
create index plaid_accounts_user_id_idx on public.plaid_accounts(user_id);
create index plaid_accounts_plaid_item_id_idx on public.plaid_accounts(plaid_item_id);

create trigger plaid_accounts_set_updated_at
before update on public.plaid_accounts
for each row
execute function public.set_updated_at();

create table public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  plaid_account_id uuid not null references public.plaid_accounts(id) on delete cascade,
  plaid_transaction_id text not null,
  amount numeric(18, 4) not null,
  iso_currency_code text,
  unofficial_currency_code text,
  date date not null,
  authorized_date date,
  datetime timestamptz,
  authorized_datetime timestamptz,
  name text not null,
  merchant_name text,
  payment_channel text,
  pending boolean not null default false,
  category text[] not null default '{}',
  personal_finance_category jsonb not null default '{}'::jsonb,
  location jsonb not null default '{}'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint transactions_plaid_transaction_id_key unique (plaid_transaction_id),
  constraint transactions_account_user_fk foreign key (plaid_account_id, user_id)
    references public.plaid_accounts(id, user_id) on delete cascade,
  constraint transactions_item_user_fk foreign key (plaid_item_id, user_id)
    references public.plaid_items(id, user_id) on delete cascade
);

create index transactions_user_date_idx on public.transactions(user_id, date desc);
create index transactions_account_date_idx on public.transactions(plaid_account_id, date desc);
create index transactions_item_id_idx on public.transactions(plaid_item_id);
create index transactions_pending_idx on public.transactions(user_id)
where pending is true;

create trigger transactions_set_updated_at
before update on public.transactions
for each row
execute function public.set_updated_at();

create table public.conversation_threads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null,
  external_id text,
  title text,
  summary text,
  metadata jsonb not null default '{}'::jsonb,
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint conversation_threads_channel_check check (channel in ('telegram', 'system'))
);

create unique index conversation_threads_id_user_id_key
on public.conversation_threads(id, user_id);

create unique index conversation_threads_channel_external_id_key
on public.conversation_threads(channel, external_id)
where external_id is not null;

create index conversation_threads_user_id_idx on public.conversation_threads(user_id);

create trigger conversation_threads_set_updated_at
before update on public.conversation_threads
for each row
execute function public.set_updated_at();

create table public.conversation_messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references public.conversation_threads(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null,
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint conversation_messages_role_check check (
    role in ('user', 'assistant', 'tool', 'system')
  ),
  constraint conversation_messages_thread_user_fk foreign key (thread_id, user_id)
    references public.conversation_threads(id, user_id) on delete cascade
);

create index conversation_messages_thread_created_at_idx
on public.conversation_messages(thread_id, created_at);

create index conversation_messages_user_created_at_idx
on public.conversation_messages(user_id, created_at desc);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  entity_type text,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_user_created_at_idx on public.audit_logs(user_id, created_at desc);
create index audit_logs_entity_idx on public.audit_logs(entity_type, entity_id);
create index audit_logs_action_created_at_idx on public.audit_logs(action, created_at desc);

create table public.memories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'stub',
  content text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index memories_user_created_at_idx on public.memories(user_id, created_at desc);

create trigger memories_set_updated_at
before update on public.memories
for each row
execute function public.set_updated_at();

create table public.investigations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'stub',
  summary text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint investigations_status_check check (
    status in ('stub', 'open', 'closed', 'needs_approval')
  )
);

create index investigations_user_created_at_idx
on public.investigations(user_id, created_at desc);

create trigger investigations_set_updated_at
before update on public.investigations
for each row
execute function public.set_updated_at();

alter table public.profiles enable row level security;
alter table public.telegram_links enable row level security;
alter table public.plaid_items enable row level security;
alter table public.plaid_item_secrets enable row level security;
alter table public.plaid_accounts enable row level security;
alter table public.transactions enable row level security;
alter table public.conversation_threads enable row level security;
alter table public.conversation_messages enable row level security;
alter table public.audit_logs enable row level security;
alter table public.memories enable row level security;
alter table public.investigations enable row level security;

create policy "profiles select own"
on public.profiles
for select
to authenticated
using (id = (select auth.uid()));

create policy "telegram_links select own"
on public.telegram_links
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "plaid_items select own"
on public.plaid_items
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "plaid_accounts select own"
on public.plaid_accounts
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "transactions select own"
on public.transactions
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "conversation_threads select own"
on public.conversation_threads
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "conversation_messages select own"
on public.conversation_messages
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "audit_logs select own"
on public.audit_logs
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "memories select own"
on public.memories
for select
to authenticated
using (user_id = (select auth.uid()));

create policy "investigations select own"
on public.investigations
for select
to authenticated
using (user_id = (select auth.uid()));

revoke all on table
  public.profiles,
  public.telegram_links,
  public.plaid_items,
  public.plaid_item_secrets,
  public.plaid_accounts,
  public.transactions,
  public.conversation_threads,
  public.conversation_messages,
  public.audit_logs,
  public.memories,
  public.investigations
from anon, authenticated;

grant select on table
  public.profiles,
  public.telegram_links,
  public.plaid_items,
  public.plaid_accounts,
  public.transactions,
  public.conversation_threads,
  public.conversation_messages,
  public.audit_logs,
  public.memories,
  public.investigations
to authenticated;

grant all on table
  public.profiles,
  public.telegram_links,
  public.plaid_items,
  public.plaid_item_secrets,
  public.plaid_accounts,
  public.transactions,
  public.conversation_threads,
  public.conversation_messages,
  public.audit_logs,
  public.memories,
  public.investigations
to service_role;
