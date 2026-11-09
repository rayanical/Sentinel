create table public.demo_transaction_context (
  marker text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  plaid_item_id uuid not null references public.plaid_items(id) on delete cascade,
  authorized_at timestamptz not null,
  city text,
  region text,
  country text,
  payment_channel text,
  created_at timestamptz not null default now()
);
alter table public.demo_transaction_context enable row level security;
grant all on public.demo_transaction_context to service_role;

create table public.gmail_send_approvals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  draft_id text not null,
  message_id text not null,
  recipient text not null,
  subject text not null,
  body text not null,
  chat_id text,
  telegram_message_id text,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'cancelled', 'changed', 'unknown')),
  created_at timestamptz not null default now()
);
alter table public.gmail_send_approvals enable row level security;
grant all on public.gmail_send_approvals to service_role;
