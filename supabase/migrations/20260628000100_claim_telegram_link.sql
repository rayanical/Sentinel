alter table public.telegram_links
drop constraint telegram_links_has_code_or_chat_check;

alter table public.telegram_links
add constraint telegram_links_has_code_or_chat_check check (
  revoked_at is not null
  or link_code_hash is not null
  or telegram_chat_id is not null
);

create or replace function public.claim_telegram_link(
  p_code_hash text,
  p_now timestamptz,
  p_telegram_chat_id bigint,
  p_telegram_user_id bigint,
  p_username text,
  p_first_name text,
  p_last_name text,
  p_metadata jsonb
)
returns table(id uuid, user_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_link public.telegram_links%rowtype;
begin
  select *
  into target_link
  from public.telegram_links
  where link_code_hash = p_code_hash
    and link_code_expires_at > p_now
    and revoked_at is null
  for update;

  if not found then
    return;
  end if;

  update public.telegram_links
  set
    telegram_chat_id = null,
    telegram_user_id = null,
    username = null,
    first_name = null,
    last_name = null,
    revoked_at = p_now
  where telegram_chat_id = p_telegram_chat_id
    and telegram_links.id <> target_link.id;

  update public.conversation_threads
  set external_id = null
  where channel = 'telegram'
    and external_id = p_telegram_chat_id::text
    and user_id <> target_link.user_id;

  return query
  update public.telegram_links
  set
    first_name = p_first_name,
    last_name = p_last_name,
    link_code_expires_at = null,
    link_code_hash = null,
    linked_at = p_now,
    metadata = p_metadata,
    telegram_chat_id = p_telegram_chat_id,
    telegram_user_id = p_telegram_user_id,
    username = p_username
  where telegram_links.id = target_link.id
    and telegram_links.link_code_hash = p_code_hash
  returning telegram_links.id, telegram_links.user_id;
end;
$$;

revoke all on function public.claim_telegram_link(
  text,
  timestamptz,
  bigint,
  bigint,
  text,
  text,
  text,
  jsonb
) from public, anon, authenticated;

grant execute on function public.claim_telegram_link(
  text,
  timestamptz,
  bigint,
  bigint,
  text,
  text,
  text,
  jsonb
) to service_role;
