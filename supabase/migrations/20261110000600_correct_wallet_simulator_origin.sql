-- Remove origin labels inferred from a generic location field. New simulator
-- events explicitly include simulatorOrigin in their recorded source keys.
update public.wallet_events
set metadata = metadata - 'simulatorOrigin'
where metadata->>'simulatorOrigin' = 'sites'
  and not coalesce(metadata->'sourceKeys' ? 'simulatorOrigin', false);
