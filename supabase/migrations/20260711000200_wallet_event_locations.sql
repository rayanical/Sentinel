alter table public.wallet_events
  add column place_label text,
  add column neighborhood text,
  add column city text,
  add column region text,
  add column country text,
  add column postal_code text,
  add column geocoded_at timestamptz,
  add column geocode_provider text;

create index wallet_events_unmatched_idx
on public.wallet_events(user_id, occurred_at desc)
where matched_transaction_id is null;
