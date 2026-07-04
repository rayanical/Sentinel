drop index if exists public.investigations_prior_assessment_idx;

create index investigations_prior_assessment_idx
  on public.investigations(user_id, transaction_id, completed_at desc)
  where status in ('completed', 'needs_user');
