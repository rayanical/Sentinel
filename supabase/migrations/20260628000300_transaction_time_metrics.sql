alter function public.query_transactions_private(uuid, jsonb)
rename to query_transactions_private_v1;

create function public.query_transactions_private(
  p_user_id uuid,
  p_query jsonb
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_time_grain text := p_query#>>'{aggregate,timeGrain}';
  v_group_by text := p_query#>>'{aggregate,groupBy}';
  v_rate_per text := p_query#>>'{aggregate,ratePer}';
  v_metrics jsonb := coalesce(p_query#>'{aggregate,metrics}', '[]'::jsonb);
  v_effective_query jsonb := p_query;
begin
  if v_time_grain is not null and v_time_grain not in ('day', 'week', 'month') then
    raise exception 'invalid transaction time grain' using errcode = '22023';
  end if;
  if v_rate_per is not null and v_rate_per not in ('day', 'week', 'month') then
    raise exception 'invalid transaction rate period' using errcode = '22023';
  end if;
  if v_time_grain is not null and v_group_by is not null then
    raise exception 'time grain cannot be combined with group by' using errcode = '22023';
  end if;
  if v_rate_per is not null and (
    v_time_grain is not null
    or v_group_by is not null
    or not (v_metrics ? 'total')
  ) then
    raise exception 'rate normalization requires an ungrouped total' using errcode = '22023';
  end if;

  if v_time_grain is not null then
    v_effective_query := jsonb_set(
      v_effective_query,
      '{aggregate,groupBy}',
      to_jsonb(v_time_grain),
      true
    );
  end if;

  return public.query_transactions_private_v1(p_user_id, v_effective_query);
end;
$$;

revoke all on function public.query_transactions_private(uuid, jsonb) from public;
revoke all on function public.query_transactions_private(uuid, jsonb) from anon;
revoke all on function public.query_transactions_private(uuid, jsonb) from authenticated;
grant execute on function public.query_transactions_private(uuid, jsonb) to service_role;

revoke all on function public.query_transactions_private_v1(uuid, jsonb) from public;
revoke all on function public.query_transactions_private_v1(uuid, jsonb) from anon;
revoke all on function public.query_transactions_private_v1(uuid, jsonb) from authenticated;
grant execute on function public.query_transactions_private_v1(uuid, jsonb) to service_role;
