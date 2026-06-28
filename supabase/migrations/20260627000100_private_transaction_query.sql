create index if not exists transactions_user_active_date_id_idx
on public.transactions(user_id, date, id)
where removed_at is null;

create index if not exists transactions_user_active_abs_amount_id_idx
on public.transactions(user_id, (abs(amount)), id)
where removed_at is null;

create or replace function public.query_transactions_private(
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
  v_operation text := p_query->>'operation';
  v_limit integer := least(greatest(coalesce((p_query->>'limit')::integer, 20), 1), 100);
  v_group_by text := p_query#>>'{aggregate,groupBy}';
  v_sort_field text := coalesce(p_query#>>'{sort,field}', 'date');
  v_sort_direction text := coalesce(p_query#>>'{sort,direction}', 'descending');
  v_cursor_value text := p_query#>>'{keyset,sortValue}';
  v_cursor_id uuid := nullif(p_query#>>'{keyset,id}', '')::uuid;
  v_result jsonb;
begin
  if v_operation not in ('list', 'aggregate') then
    raise exception 'invalid transaction query operation' using errcode = '22023';
  end if;
  if v_group_by is not null and v_group_by not in ('merchant', 'category', 'account', 'day', 'week', 'month') then
    raise exception 'invalid transaction grouping' using errcode = '22023';
  end if;
  if v_sort_field not in ('date', 'amount') or v_sort_direction not in ('ascending', 'descending') then
    raise exception 'invalid transaction ordering' using errcode = '22023';
  end if;

  if v_operation = 'list' then
    with filtered as (
      select
        t.id,
        t.plaid_account_id as account_id,
        a.name as account_name,
        a.mask as account_mask,
        t.merchant_name,
        t.name,
        abs(t.amount) as normalized_amount,
        case when t.amount < 0 then 'inflow' else 'outflow' end as direction,
        coalesce(t.iso_currency_code, t.unofficial_currency_code, 'UNKNOWN') as currency,
        t.date,
        t.datetime,
        t.pending,
        coalesce(
          nullif(t.personal_finance_category->>'primary', ''),
          nullif(t.category[1], ''),
          'Uncategorized'
        ) as canonical_category,
        t.payment_channel,
        nullif(t.location->>'city', '') as city,
        nullif(t.location->>'region', '') as region,
        nullif(t.location->>'country', '') as country
      from public.transactions t
      join public.plaid_accounts a
        on a.id = t.plaid_account_id
       and a.user_id = p_user_id
      where t.user_id = p_user_id
        and t.removed_at is null
        and (p_query#>>'{filters,from}' is null or t.date >= (p_query#>>'{filters,from}')::date)
        and (p_query#>>'{filters,to}' is null or t.date <= (p_query#>>'{filters,to}')::date)
        and (
          jsonb_array_length(coalesce(p_query#>'{filters,accountIds}', '[]'::jsonb)) = 0
          or t.plaid_account_id = any(array(
            select jsonb_array_elements_text(p_query#>'{filters,accountIds}')::uuid
          ))
        )
        and (
          p_query#>>'{filters,merchant}' is null
          or position(
            lower(p_query#>>'{filters,merchant}')
            in lower(coalesce(t.merchant_name, '') || ' ' || t.name)
          ) > 0
        )
        and (
          jsonb_array_length(coalesce(p_query#>'{filters,categories}', '[]'::jsonb)) = 0
          or coalesce(
            nullif(t.personal_finance_category->>'primary', ''),
            nullif(t.category[1], ''),
            'Uncategorized'
          ) = any(array(select jsonb_array_elements_text(p_query#>'{filters,categories}')))
        )
        and (
          jsonb_array_length(coalesce(p_query#>'{filters,paymentChannels}', '[]'::jsonb)) = 0
          or t.payment_channel = any(array(
            select jsonb_array_elements_text(p_query#>'{filters,paymentChannels}')
          ))
        )
        and (p_query#>'{filters,pending}' is null or t.pending = (p_query#>>'{filters,pending}')::boolean)
        and (
          p_query#>>'{filters,direction}' is null
          or case when t.amount < 0 then 'inflow' else 'outflow' end = p_query#>>'{filters,direction}'
        )
        and (p_query#>>'{filters,amount,minimum}' is null or abs(t.amount) >= (p_query#>>'{filters,amount,minimum}')::numeric)
        and (p_query#>>'{filters,amount,maximum}' is null or abs(t.amount) <= (p_query#>>'{filters,amount,maximum}')::numeric)
        and (
          v_cursor_value is null
          or (v_sort_field = 'date' and v_sort_direction = 'ascending' and (t.date, t.id) > (v_cursor_value::date, v_cursor_id))
          or (v_sort_field = 'date' and v_sort_direction = 'descending' and (t.date, t.id) < (v_cursor_value::date, v_cursor_id))
          or (v_sort_field = 'amount' and v_sort_direction = 'ascending' and (abs(t.amount), t.id) > (v_cursor_value::numeric, v_cursor_id))
          or (v_sort_field = 'amount' and v_sort_direction = 'descending' and (abs(t.amount), t.id) < (v_cursor_value::numeric, v_cursor_id))
        )
    ), ordered as (
      select
        id, account_id, account_name, account_mask, merchant_name, name,
        normalized_amount, direction, currency, date, datetime, pending,
        canonical_category, payment_channel, city, region, country
      from filtered
      order by
        case when v_sort_field = 'date' and v_sort_direction = 'ascending' then date end asc,
        case when v_sort_field = 'date' and v_sort_direction = 'ascending' then id end asc,
        case when v_sort_field = 'date' and v_sort_direction = 'descending' then date end desc,
        case when v_sort_field = 'date' and v_sort_direction = 'descending' then id end desc,
        case when v_sort_field = 'amount' and v_sort_direction = 'ascending' then normalized_amount end asc,
        case when v_sort_field = 'amount' and v_sort_direction = 'ascending' then id end asc,
        case when v_sort_field = 'amount' and v_sort_direction = 'descending' then normalized_amount end desc,
        case when v_sort_field = 'amount' and v_sort_direction = 'descending' then id end desc
      limit v_limit + 1
    )
    select jsonb_build_object(
      'rows', coalesce(jsonb_agg(jsonb_build_object(
        'id', id,
        'accountId', account_id,
        'accountName', account_name,
        'accountMask', account_mask,
        'merchant', merchant_name,
        'name', name,
        'amount', normalized_amount,
        'direction', direction,
        'currency', currency,
        'date', date,
        'datetime', datetime,
        'pending', pending,
        'category', canonical_category,
        'paymentChannel', payment_channel,
        'city', city,
        'region', region,
        'country', country,
        'sortValue', case when v_sort_field = 'amount' then normalized_amount::text else date::text end
      ) order by
        case when v_sort_field = 'date' and v_sort_direction = 'ascending' then date end asc,
        case when v_sort_field = 'date' and v_sort_direction = 'ascending' then id end asc,
        case when v_sort_field = 'date' and v_sort_direction = 'descending' then date end desc,
        case when v_sort_field = 'date' and v_sort_direction = 'descending' then id end desc,
        case when v_sort_field = 'amount' and v_sort_direction = 'ascending' then normalized_amount end asc,
        case when v_sort_field = 'amount' and v_sort_direction = 'ascending' then id end asc,
        case when v_sort_field = 'amount' and v_sort_direction = 'descending' then normalized_amount end desc,
        case when v_sort_field = 'amount' and v_sort_direction = 'descending' then id end desc
      ), '[]'::jsonb)
    ) into v_result
    from ordered;
    return v_result;
  end if;

  with filtered as (
    select
      t.plaid_account_id as account_id,
      a.name as account_name,
      a.mask as account_mask,
      coalesce(t.iso_currency_code, t.unofficial_currency_code, 'UNKNOWN') as currency,
      abs(t.amount) as normalized_amount,
      coalesce(
        nullif(t.personal_finance_category->>'primary', ''),
        nullif(t.category[1], ''),
        'Uncategorized'
      ) as canonical_category,
      coalesce(t.merchant_name, t.name) as merchant,
      t.date
    from public.transactions t
    join public.plaid_accounts a
      on a.id = t.plaid_account_id
     and a.user_id = p_user_id
    where t.user_id = p_user_id
      and t.removed_at is null
      and (p_query#>>'{filters,from}' is null or t.date >= (p_query#>>'{filters,from}')::date)
      and (p_query#>>'{filters,to}' is null or t.date <= (p_query#>>'{filters,to}')::date)
      and (
        jsonb_array_length(coalesce(p_query#>'{filters,accountIds}', '[]'::jsonb)) = 0
        or t.plaid_account_id = any(array(
          select jsonb_array_elements_text(p_query#>'{filters,accountIds}')::uuid
        ))
      )
      and (
        p_query#>>'{filters,merchant}' is null
        or position(
          lower(p_query#>>'{filters,merchant}')
          in lower(coalesce(t.merchant_name, '') || ' ' || t.name)
        ) > 0
      )
      and (
        jsonb_array_length(coalesce(p_query#>'{filters,categories}', '[]'::jsonb)) = 0
        or coalesce(
          nullif(t.personal_finance_category->>'primary', ''),
          nullif(t.category[1], ''),
          'Uncategorized'
        ) = any(array(select jsonb_array_elements_text(p_query#>'{filters,categories}')))
      )
      and (
        jsonb_array_length(coalesce(p_query#>'{filters,paymentChannels}', '[]'::jsonb)) = 0
        or t.payment_channel = any(array(
          select jsonb_array_elements_text(p_query#>'{filters,paymentChannels}')
        ))
      )
      and (p_query#>'{filters,pending}' is null or t.pending = (p_query#>>'{filters,pending}')::boolean)
      and (
        p_query#>>'{filters,direction}' is null
        or case when t.amount < 0 then 'inflow' else 'outflow' end = p_query#>>'{filters,direction}'
      )
      and (p_query#>>'{filters,amount,minimum}' is null or abs(t.amount) >= (p_query#>>'{filters,amount,minimum}')::numeric)
      and (p_query#>>'{filters,amount,maximum}' is null or abs(t.amount) <= (p_query#>>'{filters,amount,maximum}')::numeric)
  ), grouped as (
    select
      currency,
      case
        when v_group_by = 'merchant' then merchant
        when v_group_by = 'category' then canonical_category
        when v_group_by = 'account' then account_id::text
        when v_group_by = 'day' then date::text
        when v_group_by = 'week' then date_trunc('week', date)::date::text
        when v_group_by = 'month' then date_trunc('month', date)::date::text
        else null
      end as group_key,
      case when v_group_by = 'account' then max(account_name) else null end as account_name,
      case when v_group_by = 'account' then max(account_mask) else null end as account_mask,
      sum(normalized_amount) as total,
      count(*)::integer as count,
      avg(normalized_amount) as average,
      min(normalized_amount) as minimum,
      max(normalized_amount) as maximum
    from filtered
    group by
      currency,
      case
        when v_group_by = 'merchant' then merchant
        when v_group_by = 'category' then canonical_category
        when v_group_by = 'account' then account_id::text
        when v_group_by = 'day' then date::text
        when v_group_by = 'week' then date_trunc('week', date)::date::text
        when v_group_by = 'month' then date_trunc('month', date)::date::text
        else null
      end
  ), ordered as (
    select
      currency, group_key, account_name, account_mask,
      total, count, average, minimum, maximum
    from grouped
    order by total desc, currency asc, group_key asc nulls first
    limit v_limit + 1
  )
  select jsonb_build_object(
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'currency', currency,
      'group', group_key,
      'account', case when v_group_by = 'account' then jsonb_build_object(
        'id', group_key,
        'name', account_name,
        'mask', account_mask
      ) else null end,
      'total', total,
      'count', count,
      'average', average,
      'minimum', minimum,
      'maximum', maximum
    ) order by total desc, currency asc, group_key asc nulls first), '[]'::jsonb)
  ) into v_result
  from ordered;
  return v_result;
end;
$$;

revoke all on function public.query_transactions_private(uuid, jsonb) from public;
revoke all on function public.query_transactions_private(uuid, jsonb) from anon;
revoke all on function public.query_transactions_private(uuid, jsonb) from authenticated;
grant execute on function public.query_transactions_private(uuid, jsonb) to service_role;
