alter table public.investigations drop constraint if exists investigations_status_check;

update public.investigations
set status = case
  when status in ('closed') then 'completed'
  when status in ('needs_approval') then 'needs_user'
  else 'failed'
end
where status not in ('running', 'completed', 'failed', 'needs_user');

alter table public.investigations
  add column if not exists transaction_id uuid references public.transactions(id) on delete set null,
  add column if not exists trigger_type text not null default 'manual',
  add column if not exists assessment text,
  add column if not exists confidence text,
  add column if not exists result jsonb,
  add column if not exists eve_session_id text,
  add column if not exists completed_at timestamptz,
  alter column status set default 'running';

alter table public.investigations
  add constraint investigations_status_check
    check (status in ('running', 'completed', 'failed', 'needs_user')),
  add constraint investigations_trigger_type_check
    check (trigger_type in ('manual', 'webhook')),
  add constraint investigations_assessment_check
    check (assessment is null or assessment in ('likely_explained', 'needs_user_confirmation', 'concerning', 'insufficient_evidence')),
  add constraint investigations_confidence_check
    check (confidence is null or confidence in ('low', 'medium', 'high'));

create index if not exists investigations_user_transaction_created_at_idx
on public.investigations(user_id, transaction_id, created_at desc);

create index if not exists investigations_user_status_created_at_idx
on public.investigations(user_id, status, created_at desc);
