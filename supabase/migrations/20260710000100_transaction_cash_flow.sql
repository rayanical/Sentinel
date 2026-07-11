create function public.query_transaction_cash_flow_private(
  p_user_id uuid,
  p_query jsonb
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with filtered as (
    select
      coalesce(t.iso_currency_code, t.unofficial_currency_code, 'UNKNOWN') as currency,
      t.amount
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
      and (p_query#>>'{filters,amount,minimum}' is null or abs(t.amount) >= (p_query#>>'{filters,amount,minimum}')::numeric)
      and (p_query#>>'{filters,amount,maximum}' is null or abs(t.amount) <= (p_query#>>'{filters,amount,maximum}')::numeric)
  ), totals as (
    select
      currency,
      coalesce(sum(abs(amount)) filter (where amount > 0), 0) as spent,
      coalesce(sum(abs(amount)) filter (where amount < 0), 0) as received
    from filtered
    group by currency
  ), projected as (
    select
      currency,
      spent,
      received,
      received - spent as net,
      received + spent as gross_movement
    from totals
  )
  select jsonb_build_object(
    'rows', coalesce(jsonb_agg(jsonb_build_object(
      'currency', currency,
      'spent', spent::text,
      'received', received::text,
      'net', net::text,
      'grossMovement', gross_movement::text,
      'display', jsonb_build_object(
        'spent', to_char(round(spent, 2), 'FM999999999999999990.00'),
        'received', to_char(round(received, 2), 'FM999999999999999990.00'),
        'net', to_char(round(net, 2), 'FM999999999999999990.00'),
        'grossMovement', to_char(round(gross_movement, 2), 'FM999999999999999990.00')
      )
    ) order by currency), '[]'::jsonb)
  )
  from projected;
$$;

revoke all on function public.query_transaction_cash_flow_private(uuid, jsonb) from public;
revoke all on function public.query_transaction_cash_flow_private(uuid, jsonb) from anon;
revoke all on function public.query_transaction_cash_flow_private(uuid, jsonb) from authenticated;
grant execute on function public.query_transaction_cash_flow_private(uuid, jsonb) to service_role;
