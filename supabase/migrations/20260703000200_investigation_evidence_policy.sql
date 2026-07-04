drop index if exists public.investigations_parent_investigation_id_idx;

alter table public.investigations
  drop column if exists parent_investigation_id;

create index if not exists investigations_prior_assessment_idx
  on public.investigations(user_id, transaction_id, completed_at desc)
  where status = 'completed';
