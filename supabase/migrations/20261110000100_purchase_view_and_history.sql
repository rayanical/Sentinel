alter table public.plaid_items add column history_requested_days integer;

create or replace function public.transaction_history_coverage(p_user_id uuid, p_query jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
    'institution', i.institution_name,
    'requestedFrom', case when i.history_requested_days is not null then ((i.created_at at time zone 'UTC')::date - i.history_requested_days)::text else null end,
    'historicalReady', (
      select bool_or((e.payload->>'historical_update_complete')::boolean) from public.plaid_webhook_events e
      where e.plaid_item_id = i.id and e.status = 'processed'
        and e.webhook_code = 'SYNC_UPDATES_AVAILABLE'
        and jsonb_typeof(e.payload->'historical_update_complete') = 'boolean'
    ),
    'initialReady', (
      select bool_or((e.payload->>'initial_update_complete')::boolean) from public.plaid_webhook_events e
      where e.plaid_item_id = i.id and e.status = 'processed'
        and e.webhook_code = 'SYNC_UPDATES_AVAILABLE'
        and jsonb_typeof(e.payload->'initial_update_complete') = 'boolean'
    ),
    'lastSyncedAt', i.transactions_last_synced_at,
    'connectionStatus', case when i.needs_update or i.item_error_code is not null then 'needs_update' else i.status end
  )), '[]'::jsonb))
  from public.plaid_items i
  where i.user_id = p_user_id and i.status <> 'removed'
    and (jsonb_array_length(coalesce(p_query#>'{filters,accountIds}', '[]'::jsonb)) = 0
      or exists (select 1 from public.plaid_accounts a where a.plaid_item_id = i.id and a.user_id = p_user_id and a.id = any(array(select jsonb_array_elements_text(p_query#>'{filters,accountIds}')::uuid))));
$$;

create or replace function public.query_purchases_private(p_user_id uuid, p_query jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  with entries as (
    select t.id, 'bank'::text as source, t.plaid_account_id as account_id, a.name as account_name, a.mask as account_mask,
      t.merchant_name as merchant, t.name, abs(t.amount) as amount,
      case when t.amount < 0 then 'inflow' else 'outflow' end as direction,
      coalesce(t.iso_currency_code, t.unofficial_currency_code, 'UNKNOWN') as currency,
      t.date, t.datetime, coalesce(t.authorized_datetime, t.datetime, t.date::timestamp at time zone coalesce(nullif(p_query->>'timezone',''), 'UTC')) as sort_time, t.pending,
      coalesce(nullif(t.personal_finance_category->>'primary', ''), nullif(t.category[1], ''), 'Uncategorized') as category,
      t.payment_channel, nullif(t.location->>'city', '') as city, nullif(t.location->>'region', '') as region,
      nullif(t.location->>'country', '') as country, w.id as wallet_event_id, w.match_status as wallet_match_status,
      w.occurred_at as wallet_occurred_at, w.city as wallet_city, w.region as wallet_region, w.country as wallet_country
    from public.transactions t join public.plaid_accounts a on a.id = t.plaid_account_id and a.user_id = p_user_id
    left join lateral (select id, match_status, occurred_at, city, region, country from public.wallet_events where user_id = p_user_id and matched_transaction_id = t.id order by occurred_at desc, id desc limit 1) w on true
    where t.user_id = p_user_id and t.removed_at is null
    union all
    select w.id, 'wallet', null::uuid, null::text, null::text, w.merchant, coalesce(w.merchant, 'Wallet purchase'), w.amount,
      'outflow', coalesce(w.currency, 'UNKNOWN'), (w.occurred_at at time zone coalesce(nullif(p_query->>'timezone',''), 'UTC'))::date,
      w.occurred_at, w.occurred_at, null::boolean, null::text, null::text, w.city, w.region, w.country, w.id, w.match_status, w.occurred_at, w.city, w.region, w.country
    from public.wallet_events w where w.user_id = p_user_id and w.matched_transaction_id is null
  ), filtered as (
    select * from entries e where
      (p_query#>>'{filters,from}' is null or e.date >= (p_query#>>'{filters,from}')::date)
      and (p_query#>>'{filters,to}' is null or e.date <= (p_query#>>'{filters,to}')::date)
      and (jsonb_array_length(coalesce(p_query#>'{filters,accountIds}', '[]'::jsonb)) = 0 or e.account_id = any(array(select jsonb_array_elements_text(p_query#>'{filters,accountIds}')::uuid)))
      and (p_query#>>'{filters,merchant}' is null or position(lower(p_query#>>'{filters,merchant}') in lower(coalesce(e.merchant, '') || ' ' || e.name)) > 0)
      and (jsonb_array_length(coalesce(p_query#>'{filters,categories}', '[]'::jsonb)) = 0 or e.category = any(array(select jsonb_array_elements_text(p_query#>'{filters,categories}'))))
      and (jsonb_array_length(coalesce(p_query#>'{filters,paymentChannels}', '[]'::jsonb)) = 0 or e.payment_channel = any(array(select jsonb_array_elements_text(p_query#>'{filters,paymentChannels}'))))
      and (p_query#>'{filters,pending}' is null or e.pending = (p_query#>>'{filters,pending}')::boolean)
      and (p_query#>>'{filters,direction}' is null or e.direction = p_query#>>'{filters,direction}')
      and (p_query#>>'{filters,amount,minimum}' is null or e.amount >= (p_query#>>'{filters,amount,minimum}')::numeric)
      and (p_query#>>'{filters,amount,maximum}' is null or e.amount <= (p_query#>>'{filters,amount,maximum}')::numeric)
      and (p_query#>>'{keyset,sortValue}' is null
        or (p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'ascending' and (e.date, e.sort_time, e.id, e.source) > ((p_query#>>'{keyset,sortValue}')::date, (p_query#>>'{keyset,sortTime}')::timestamptz, (p_query#>>'{keyset,id}')::uuid, p_query#>>'{keyset,source}'))
        or (p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'descending' and (e.date, e.sort_time, e.id, e.source) < ((p_query#>>'{keyset,sortValue}')::date, (p_query#>>'{keyset,sortTime}')::timestamptz, (p_query#>>'{keyset,id}')::uuid, p_query#>>'{keyset,source}'))
        or (p_query#>>'{sort,field}' = 'amount' and p_query#>>'{sort,direction}' = 'ascending' and (e.amount, e.id, e.source) > ((p_query#>>'{keyset,sortValue}')::numeric, (p_query#>>'{keyset,id}')::uuid, p_query#>>'{keyset,source}'))
        or (p_query#>>'{sort,field}' = 'amount' and p_query#>>'{sort,direction}' = 'descending' and (e.amount, e.id, e.source) < ((p_query#>>'{keyset,sortValue}')::numeric, (p_query#>>'{keyset,id}')::uuid, p_query#>>'{keyset,source}')))
  ), ordered as (
    select * from filtered order by
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'ascending' then date end asc,
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'descending' then date end desc,
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'ascending' then sort_time end asc,
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'descending' then sort_time end desc,
      case when p_query#>>'{sort,field}' = 'amount' and p_query#>>'{sort,direction}' = 'ascending' then amount end asc,
      case when p_query#>>'{sort,field}' = 'amount' and p_query#>>'{sort,direction}' = 'descending' then amount end desc,
      case when p_query#>>'{sort,direction}' = 'ascending' then id end asc,
      case when p_query#>>'{sort,direction}' = 'descending' then id end desc,
      case when p_query#>>'{sort,direction}' = 'ascending' then source end asc,
      case when p_query#>>'{sort,direction}' = 'descending' then source end desc
    limit least(greatest(coalesce((p_query->>'limit')::int, 20),1),100)+1
  )
  select jsonb_build_object('rows', coalesce(jsonb_agg(jsonb_build_object(
    'id', id, 'source', source, 'accountId', account_id, 'accountName', account_name, 'accountMask', account_mask,
    'merchant', merchant, 'name', name, 'amount', amount, 'direction', direction, 'currency', currency,
    'date', date, 'datetime', datetime, 'pending', pending, 'category', category, 'paymentChannel', payment_channel,
    'city', city, 'region', region, 'country', country, 'walletEventId', wallet_event_id,
    'walletMatchStatus', wallet_match_status,
    'walletOccurredAt', wallet_occurred_at, 'walletCity', wallet_city, 'walletRegion', wallet_region, 'walletCountry', wallet_country,
    'sortValue', case when p_query#>>'{sort,field}' = 'amount' then amount::text else date::text end,
    'sortTime', sort_time
  ) order by
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'ascending' then date end asc,
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'descending' then date end desc,
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'ascending' then sort_time end asc,
      case when p_query#>>'{sort,field}' = 'date' and p_query#>>'{sort,direction}' = 'descending' then sort_time end desc,
      case when p_query#>>'{sort,field}' = 'amount' and p_query#>>'{sort,direction}' = 'ascending' then amount end asc,
      case when p_query#>>'{sort,field}' = 'amount' and p_query#>>'{sort,direction}' = 'descending' then amount end desc,
      case when p_query#>>'{sort,direction}' = 'ascending' then id end asc,
      case when p_query#>>'{sort,direction}' = 'descending' then id end desc,
      case when p_query#>>'{sort,direction}' = 'ascending' then source end asc,
      case when p_query#>>'{sort,direction}' = 'descending' then source end desc
  ), '[]'::jsonb), 'coverage', public.transaction_history_coverage(p_user_id, p_query)) from ordered;
$$;

revoke all on function public.transaction_history_coverage(uuid,jsonb) from public, anon, authenticated;
revoke all on function public.query_purchases_private(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.transaction_history_coverage(uuid,jsonb) to service_role;
grant execute on function public.query_purchases_private(uuid,jsonb) to service_role;
