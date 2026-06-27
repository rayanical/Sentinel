create or replace function public.acquire_plaid_sync_lock(
  p_item_id uuid,
  p_lock_token uuid,
  p_lock_expires_at timestamptz
)
returns table (
  id uuid,
  plaid_item_id text,
  sync_cursor text,
  user_id uuid
)
language sql
security definer
set search_path = public
as $$
  update public.plaid_items
  set
    sync_lock_token = p_lock_token,
    sync_lock_expires_at = p_lock_expires_at
  where plaid_items.id = p_item_id
    and (
      plaid_items.sync_lock_expires_at is null
      or plaid_items.sync_lock_expires_at < now()
    )
  returning
    plaid_items.id,
    plaid_items.plaid_item_id,
    plaid_items.sync_cursor,
    plaid_items.user_id;
$$;

revoke all on function public.acquire_plaid_sync_lock(uuid, uuid, timestamptz)
from public, anon, authenticated;

grant execute on function public.acquire_plaid_sync_lock(uuid, uuid, timestamptz)
to service_role;
