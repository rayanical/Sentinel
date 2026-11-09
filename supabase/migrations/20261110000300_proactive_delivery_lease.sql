create or replace function public.claim_proactive_investigation_batch(
  p_batch_id uuid,
  p_lease_token uuid,
  p_lease_expires_at timestamptz
)
returns setof public.proactive_investigation_batches
language sql
security definer
set search_path = public
as $$
  update public.proactive_investigation_batches as batches
  set status = 'running',
      attempts = attempts + 1,
      lease_token = p_lease_token,
      lease_expires_at = p_lease_expires_at,
      started_at = coalesce(started_at, now()),
      failure_code = null
  where id = p_batch_id
    and attempts < 3
    and available_at <= now()
    and (
      status in ('queued', 'failed') or
      (status in ('running', 'awaiting_delivery') and
        (lease_expires_at is null or lease_expires_at < now()))
    )
  returning batches.*;
$$;
