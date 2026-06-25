alter table public.telegram_links
alter column linked_at drop not null,
alter column linked_at drop default;
