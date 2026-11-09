begin;
do $$
declare
  uid uuid := gen_random_uuid(); item uuid := gen_random_uuid(); acct uuid := gen_random_uuid(); install uuid := gen_random_uuid(); tx uuid := gen_random_uuid(); matched uuid := gen_random_uuid();
  wallet1 uuid := gen_random_uuid(); wallet2 uuid := gen_random_uuid(); other_uid uuid := gen_random_uuid();
  query jsonb; page1 jsonb; page2 jsonb; filtered jsonb; first_row jsonb; second_row jsonb;
begin
  insert into auth.users(id) values(uid);
  insert into public.profiles(id) values(uid) on conflict do nothing;
  insert into public.plaid_items(id,user_id,plaid_item_id,history_requested_days,transactions_last_synced_at) values(item,uid,'purchase-view-' || item,90,now());
  insert into public.plaid_accounts(id,user_id,plaid_item_id,plaid_account_id,name,type) values(acct,uid,item,'purchase-view-' || acct,'Checking','depository');
  insert into public.wallet_installations(id,user_id,secret_hash) values(install,uid,'fixture');
  insert into public.transactions(id,user_id,plaid_item_id,plaid_account_id,plaid_transaction_id,amount,date,name,merchant_name)
    values (tx,uid,item,acct,'purchase-view-' || tx,11.25,'2026-11-08','PurchaseViewFixture','PurchaseViewFixture');
  insert into public.wallet_events(id,installation_id,user_id,event_key,amount,currency,merchant,occurred_at,match_status,matched_transaction_id)
    values
      (matched,install,uid,'purchase-view-' || matched,11.25,'USD','PurchaseViewFixture','2026-11-08T12:00:00Z','matched',tx),
      (wallet1,install,uid,'purchase-view-' || wallet1,12.25,'USD','PurchaseViewFixture','2026-11-08T12:30:00Z','unmatched',null),
      (wallet2,install,uid,'purchase-view-' || wallet2,13.25,'USD','PurchaseViewFixture','2026-11-08T13:00:00Z','ambiguous',null);
  query := '{"operation":"list","limit":1,"timezone":"UTC","filters":{"merchant":"PurchaseViewFixture"},"sort":{"field":"date","direction":"descending"}}'::jsonb;
  if (public.transaction_history_coverage(uid,query)->'items'->0->>'historicalReady') is not null then raise exception 'history with no completion event must be unknown'; end if;
  insert into public.plaid_webhook_events(body_sha256,event_key,plaid_item_id,webhook_type,webhook_code,payload,status)
    values(repeat('a',64),repeat('a',64),item,'TRANSACTIONS','SYNC_UPDATES_AVAILABLE','{"historical_update_complete":false,"initial_update_complete":true}', 'processed');
  if public.transaction_history_coverage(uid,query)->'items'->0->'historicalReady' <> 'false'::jsonb then raise exception 'history should be loading'; end if;
  insert into public.plaid_webhook_events(body_sha256,event_key,plaid_item_id,webhook_type,webhook_code,payload,status)
    values(repeat('b',64),repeat('b',64),item,'TRANSACTIONS','SYNC_UPDATES_AVAILABLE','{"historical_update_complete":true,"initial_update_complete":true}', 'processed');
  if public.transaction_history_coverage(uid,query)->'items'->0->'historicalReady' <> 'true'::jsonb then raise exception 'history completion event ignored'; end if;
  page1 := public.query_purchases_private(uid, query);
  first_row := page1->'rows'->0;
  if jsonb_array_length(page1->'rows') <> 2 then raise exception 'expected limit+1 rows'; end if;
  if first_row->>'id' <> wallet2::text then raise exception 'same-day observations must be sorted by their available time'; end if;
  page2 := public.query_purchases_private(uid, jsonb_set(query,'{keyset}',jsonb_build_object('id',first_row->>'id','source',first_row->>'source','sortValue',first_row->>'sortValue','sortTime',first_row->>'sortTime')));
  second_row := page2->'rows'->0;
  if second_row->>'id' <> wallet1::text then raise exception 'cursor did not preserve same-day time order'; end if;
  if first_row->>'id' = second_row->>'id' and first_row->>'source' = second_row->>'source' then raise exception 'cursor repeated an entry'; end if;
  query := jsonb_set(query,'{limit}','100');
  page1 := public.query_purchases_private(uid,query);
  if jsonb_array_length(page1->'rows') <> 3 then raise exception 'expected one bank and two unmatched wallet records'; end if;
  if not exists (select 1 from jsonb_array_elements(page1->'rows') row where row->>'id'=tx::text and row->>'walletEventId'=matched::text) then raise exception 'matched wallet evidence not attached to bank record'; end if;
  if not exists (select 1 from jsonb_array_elements(page1->'rows') row where row->>'id'=wallet2::text and row->>'walletMatchStatus'='ambiguous') then raise exception 'ambiguous observation omitted'; end if;
  if (public.query_transaction_cash_flow_private(uid,query)->'rows'->0->>'spent')::numeric <> 11.25 then raise exception 'wallet observations changed bank spending totals'; end if;
  filtered := public.query_purchases_private(uid,jsonb_set(query,'{filters,accountIds}',jsonb_build_array(acct)));
  if jsonb_array_length(filtered->'rows') <> 1 or filtered->'rows'->0->>'source' <> 'bank' then raise exception 'account filter included an unknown wallet account'; end if;
  query := jsonb_set(jsonb_set(query,'{limit}','1'),'{sort}','{"field":"amount","direction":"ascending"}');
  page1 := public.query_purchases_private(uid,query);
  first_row := page1->'rows'->0;
  if first_row->>'id' <> tx::text then raise exception 'amount sorting must include bank records'; end if;
  page2 := public.query_purchases_private(uid,jsonb_set(query,'{keyset}',jsonb_build_object('id',first_row->>'id','source',first_row->>'source','sortValue',first_row->>'sortValue','sortTime',first_row->>'sortTime')));
  if page2->'rows'->0->>'id' <> wallet1::text then raise exception 'amount cursor skipped wallet purchase'; end if;
  if jsonb_array_length(public.query_purchases_private(other_uid,query)->'rows') <> 0 then raise exception 'another user saw purchase records'; end if;
end $$;
rollback;
