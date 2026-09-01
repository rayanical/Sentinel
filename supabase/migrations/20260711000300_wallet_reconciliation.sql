alter table public.wallet_events
  add column match_status text not null default 'unmatched',
  add column match_confidence text,
  add column match_score integer,
  add column match_reasons jsonb not null default '[]'::jsonb,
  add column matched_at timestamptz,
  add constraint wallet_events_match_status_check
    check (match_status in ('unmatched', 'provisional', 'matched', 'ambiguous', 'expired')),
  add constraint wallet_events_match_confidence_check
    check (match_confidence is null or match_confidence in ('low', 'medium', 'high')),
  add constraint wallet_events_match_score_check
    check (match_score is null or match_score between 0 and 100);

create unique index wallet_events_one_per_transaction_idx
on public.wallet_events(matched_transaction_id)
where matched_transaction_id is not null;

create index wallet_events_reconciliation_queue_idx
on public.wallet_events(user_id, occurred_at desc)
where match_status in ('unmatched', 'ambiguous', 'provisional');
