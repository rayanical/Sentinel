begin;

select plan(1);

insert into auth.users (id) values
  ('10000000-0000-4000-8000-000000000001'),
  ('10000000-0000-4000-8000-000000000002');

insert into public.profiles (id, timezone) values
  ('10000000-0000-4000-8000-000000000001', 'UTC'),
  ('10000000-0000-4000-8000-000000000002', 'UTC');

insert into public.plaid_items (id, user_id, plaid_item_id) values
  ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'test-item-a'),
  ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002', 'test-item-b');

insert into public.plaid_accounts (
  id, user_id, plaid_item_id, plaid_account_id, name, mask, type
) values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'test-account-a1', 'Checking', '1111', 'depository'),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'test-account-a2', 'Checking', '2222', 'depository'),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', 'test-account-b1', 'Checking', '3333', 'depository');

insert into public.transactions (
  user_id, plaid_item_id, plaid_account_id, plaid_transaction_id,
  amount, iso_currency_code, date, name, merchant_name,
  category, personal_finance_category, location
)
select
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  'scale-' || value,
  value::numeric,
  'USD',
  '2026-06-15',
  'Scale transaction',
  'Scale Merchant',
  array['LEGACY'],
  '{"primary":"GENERAL_MERCHANDISE"}'::jsonb,
  '{"city":"Chicago","region":"IL","country":"US","address":"must-not-leak","lat":41.0}'::jsonb
from generate_series(1, 6001) value;

insert into public.transactions (
  user_id, plaid_item_id, plaid_account_id, plaid_transaction_id,
  amount, iso_currency_code, date, name, merchant_name, removed_at
) values
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003', 'other-user', 99999, 'USD', '2026-06-15', 'Other user', 'Scale Merchant', null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'removed', 88888, 'USD', '2026-06-15', 'Removed', 'Scale Merchant', now()),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'decimal-usd-1', 0.1, 'USD', '2026-06-15', 'Decimal one', 'Decimal Merchant', null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'decimal-usd-2', 0.2, 'USD', '2026-06-15', 'Decimal two', 'Decimal Merchant', null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'decimal-eur', 1.1, 'EUR', '2026-06-15', 'Decimal euro', 'Decimal Merchant', null),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'category', 10, 'USD', '2026-06-15', 'Category', 'Category Merchant', null);

insert into public.transactions (
  user_id, plaid_item_id, plaid_account_id, plaid_transaction_id,
  amount, iso_currency_code, date, name, merchant_name, pending, payment_channel,
  category, personal_finance_category
) values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'signed-outflow', 28.34, 'USD', '2026-06-10', 'Signed outflow', 'Signed Merchant', true, 'online', array['LEGACY'], '{"primary":"TRANSFER_OUT"}'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000002', 'signed-inflow', -800, 'USD', '2026-06-11', 'Signed inflow', 'Signed Merchant', false, 'in store', array['LEGACY'], '{"primary":"INCOME"}'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'date-key-1', 1, 'USD', '2026-06-01', 'Date one', 'Date Keyset', false, 'online', array['TEST'], '{}'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'date-key-2', 2, 'USD', '2026-06-02', 'Date two', 'Date Keyset', false, 'online', array['TEST'], '{}'),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'date-key-3', 3, 'USD', '2026-06-03', 'Date three', 'Date Keyset', false, 'online', array['TEST'], '{}');

update public.transactions
set category = array['LEGACY_ONE', 'LEGACY_TWO'],
    personal_finance_category = '{"primary":"DINING"}'::jsonb
where plaid_transaction_id = 'category';

insert into public.transactions (
  user_id, plaid_item_id, plaid_account_id, plaid_transaction_id,
  amount, iso_currency_code, date, name, merchant_name
)
select
  '10000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  'group-' || value,
  1,
  'USD',
  '2026-06-15',
  'Grouped transaction',
  'Grouped Merchant ' || lpad(value::text, 3, '0')
from generate_series(1, 101) value;

insert into public.transactions (
  id, user_id, plaid_item_id, plaid_account_id, plaid_transaction_id,
  amount, iso_currency_code, date, name, merchant_name
) values
  ('40000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'tie-1', 42, 'USD', '2026-06-20', 'Tie one', 'Tie Merchant'),
  ('40000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'tie-2', 42, 'USD', '2026-06-20', 'Tie two', 'Tie Merchant');

insert into public.transactions (
  id, user_id, plaid_item_id, plaid_account_id, plaid_transaction_id,
  amount, iso_currency_code, date, name, merchant_name
) values
  ('41000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'grain-1', 100.0001, 'USD', '2026-06-03', 'Partial first week', 'Metric Grain'),
  ('41000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'grain-2', 200.0001, 'USD', '2026-06-09', 'Full middle week', 'Metric Grain'),
  ('41000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', '30000000-0000-4000-8000-000000000001', 'grain-3', 300.0001, 'USD', '2026-06-17', 'Partial final week', 'Metric Grain');

do $$
declare
  first_page jsonb;
  second_page jsonb;
  aggregates jsonb;
  cash_flow jsonb;
  row_data jsonb;
begin
  if has_function_privilege('anon', 'public.query_transactions_private(uuid,jsonb)', 'execute') then
    raise exception 'anon must not execute private transaction query';
  end if;
  if has_function_privilege('authenticated', 'public.query_transactions_private(uuid,jsonb)', 'execute') then
    raise exception 'authenticated must not execute private transaction query';
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":1,"filters":{"merchant":"Scale"},"sort":{"field":"amount","direction":"descending"}}'
  );
  row_data := first_page->'rows'->0;
  if (row_data->>'amount')::numeric <> 6001 then
    raise exception 'database-side query missed rows beyond 5000: %', row_data;
  end if;
  if row_data ? 'metadata' or row_data ? 'location' or row_data ? 'plaidTransactionId' then
    raise exception 'unsafe columns leaked: %', row_data;
  end if;
  if row_data->>'city' <> 'Chicago' or row_data ? 'address' then
    raise exception 'location projection is unsafe: %', row_data;
  end if;

  second_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object(
      'operation', 'list',
      'limit', 1,
      'filters', jsonb_build_object('merchant', 'Scale'),
      'sort', jsonb_build_object('field', 'amount', 'direction', 'descending'),
      'keyset', jsonb_build_object('sortValue', row_data->>'sortValue', 'id', row_data->>'id')
    )
  );
  if (second_page->'rows'->0->>'amount')::numeric <> 6000 then
    raise exception 'amount keyset pagination is unstable: %', second_page;
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":1,"filters":{"merchant":"Scale"},"sort":{"field":"amount","direction":"ascending"}}'
  );
  row_data := first_page->'rows'->0;
  second_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object(
      'operation', 'list', 'limit', 1,
      'filters', jsonb_build_object('merchant', 'Scale'),
      'sort', jsonb_build_object('field', 'amount', 'direction', 'ascending'),
      'keyset', jsonb_build_object('sortValue', row_data->>'sortValue', 'id', row_data->>'id')
    )
  );
  if (row_data->>'amount')::numeric <> 1 or (second_page->'rows'->0->>'amount')::numeric <> 2 then
    raise exception 'ascending amount keyset pagination is unstable';
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":1,"filters":{"merchant":"Date Keyset"},"sort":{"field":"date","direction":"ascending"}}'
  );
  row_data := first_page->'rows'->0;
  second_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object(
      'operation', 'list', 'limit', 1,
      'filters', jsonb_build_object('merchant', 'Date Keyset'),
      'sort', jsonb_build_object('field', 'date', 'direction', 'ascending'),
      'keyset', jsonb_build_object('sortValue', row_data->>'sortValue', 'id', row_data->>'id')
    )
  );
  if row_data->>'date' <> '2026-06-01' or second_page->'rows'->0->>'date' <> '2026-06-02' then
    raise exception 'ascending date keyset pagination is unstable';
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":1,"filters":{"merchant":"Date Keyset"},"sort":{"field":"date","direction":"descending"}}'
  );
  row_data := first_page->'rows'->0;
  second_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object(
      'operation', 'list', 'limit', 1,
      'filters', jsonb_build_object('merchant', 'Date Keyset'),
      'sort', jsonb_build_object('field', 'date', 'direction', 'descending'),
      'keyset', jsonb_build_object('sortValue', row_data->>'sortValue', 'id', row_data->>'id')
    )
  );
  if row_data->>'date' <> '2026-06-03' or second_page->'rows'->0->>'date' <> '2026-06-02' then
    raise exception 'descending date keyset pagination is unstable';
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":1,"filters":{"merchant":"Tie Merchant"},"sort":{"field":"amount","direction":"ascending"}}'
  );
  row_data := first_page->'rows'->0;
  second_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object(
      'operation', 'list', 'limit', 1,
      'filters', jsonb_build_object('merchant', 'Tie Merchant'),
      'sort', jsonb_build_object('field', 'amount', 'direction', 'ascending'),
      'keyset', jsonb_build_object('sortValue', row_data->>'sortValue', 'id', row_data->>'id')
    )
  );
  if row_data->>'id' <> '40000000-0000-4000-8000-000000000001'
     or second_page->'rows'->0->>'id' <> '40000000-0000-4000-8000-000000000002' then
    raise exception 'ascending UUID tie-break ordering is unstable';
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":1,"filters":{"merchant":"Tie Merchant"},"sort":{"field":"date","direction":"descending"}}'
  );
  row_data := first_page->'rows'->0;
  second_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    jsonb_build_object(
      'operation', 'list', 'limit', 1,
      'filters', jsonb_build_object('merchant', 'Tie Merchant'),
      'sort', jsonb_build_object('field', 'date', 'direction', 'descending'),
      'keyset', jsonb_build_object('sortValue', row_data->>'sortValue', 'id', row_data->>'id')
    )
  );
  if row_data->>'id' <> '40000000-0000-4000-8000-000000000002'
     or second_page->'rows'->0->>'id' <> '40000000-0000-4000-8000-000000000001' then
    raise exception 'descending UUID tie-break ordering is unstable';
  end if;

  first_page := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"list","limit":2,"filters":{"merchant":"Signed","accountIds":["30000000-0000-4000-8000-000000000002"],"categories":["INCOME"],"paymentChannels":["in store"],"pending":false,"direction":"inflow","amount":{"minimum":800,"maximum":800},"from":"2026-06-11","to":"2026-06-11"},"sort":{"field":"date","direction":"descending"}}'
  );
  if jsonb_array_length(first_page->'rows') <> 1
     or first_page->'rows'->0->>'direction' <> 'inflow'
     or (first_page->'rows'->0->>'amount')::numeric <> 800 then
    raise exception 'combined database-side filters or Plaid sign normalization failed: %', first_page;
  end if;

  aggregates := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"aggregate","limit":20,"filters":{"merchant":"Decimal"},"aggregate":{"metrics":["total"]}}'
  );
  if jsonb_array_length(aggregates->'rows') <> 2 then
    raise exception 'mixed currencies were combined: %', aggregates;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(aggregates->'rows') item
    where item->>'currency' = 'USD' and (item->>'total')::numeric = 0.3
  ) then
    raise exception 'Postgres numeric total was not preserved: %', aggregates;
  end if;

  cash_flow := public.query_transaction_cash_flow_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"cash_flow","filters":{"merchant":"Signed","from":"2026-06-10","to":"2026-06-11"}}'
  );
  row_data := cash_flow->'rows'->0;
  if jsonb_array_length(cash_flow->'rows') <> 1
     or row_data->>'currency' <> 'USD'
     or (row_data->>'spent')::numeric <> 28.34
     or (row_data->>'received')::numeric <> 800
     or (row_data->>'net')::numeric <> 771.66
     or (row_data->>'grossMovement')::numeric <> 828.34
     or row_data->'display'->>'net' <> '771.66' then
    raise exception 'cash flow did not preserve exact Plaid semantics: %', cash_flow;
  end if;

  aggregates := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"aggregate","limit":20,"filters":{"merchant":"Category"},"aggregate":{"metrics":["count"],"groupBy":"category"}}'
  );
  if jsonb_array_length(aggregates->'rows') <> 1
     or aggregates->'rows'->0->>'group' <> 'DINING'
     or (aggregates->'rows'->0->>'count')::integer <> 1 then
    raise exception 'canonical category grouping is incorrect: %', aggregates;
  end if;

  aggregates := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"aggregate","limit":20,"filters":{"merchant":"Decimal"},"aggregate":{"metrics":["count"],"groupBy":"account"}}'
  );
  if jsonb_array_length(aggregates->'rows') <> 2
     or aggregates->'rows'->0->'account'->>'id' = aggregates->'rows'->1->'account'->>'id' then
    raise exception 'duplicate account names collapsed distinct accounts: %', aggregates;
  end if;

  aggregates := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"aggregate","limit":100,"filters":{"merchant":"Grouped"},"aggregate":{"metrics":["total"],"groupBy":"merchant"}}'
  );
  if jsonb_array_length(aggregates->'rows') <> 101 then
    raise exception 'aggregate lookahead must be exactly limit + 1: %', jsonb_array_length(aggregates->'rows');
  end if;
  if aggregates->'rows'->0->>'group' <> 'Grouped Merchant 001'
     or aggregates->'rows'->1->>'group' <> 'Grouped Merchant 002' then
    raise exception 'aggregate JSON sequence is not deterministic: %', aggregates->'rows';
  end if;

  aggregates := public.query_transactions_private(
    '10000000-0000-4000-8000-000000000001',
    '{"operation":"aggregate","limit":20,"filters":{"merchant":"Metric Grain","from":"2026-06-03","to":"2026-06-17"},"aggregate":{"metrics":["total"],"timeGrain":"week"}}'
  );
  if jsonb_array_length(aggregates->'rows') <> 3
     or aggregates->'rows'->0->>'group' <> '2026-06-15'
     or aggregates->'rows'->2->>'group' <> '2026-06-01' then
    raise exception 'partial calendar week buckets are incorrect: %', aggregates;
  end if;

  begin
    perform public.query_transactions_private(
      '10000000-0000-4000-8000-000000000001',
      '{"operation":"aggregate","filters":{},"aggregate":{"metrics":["count"],"ratePer":"week"}}'
    );
    raise exception 'invalid rate query was accepted';
  exception when sqlstate '22023' then
    null;
  end;
end;
$$;

select pass('private transaction query invariants hold');
select * from finish();

rollback;
