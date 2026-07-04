alter table public.investigations
  add column if not exists parent_investigation_id uuid
    references public.investigations(id) on delete set null;

create index if not exists investigations_parent_investigation_id_idx
on public.investigations(parent_investigation_id)
where parent_investigation_id is not null;
