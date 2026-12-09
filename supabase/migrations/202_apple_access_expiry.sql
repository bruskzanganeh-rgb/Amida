BEGIN;
-- Match the server resolver: Apple access requires a future verified period end,
-- except for explicit administrator overrides. Other providers are unchanged.
DO $$
DECLARE definition text; updated text; signature text;
BEGIN
 FOREACH signature IN ARRAY ARRAY['public.consume_invoice_quota()', 'public.complete_registration(uuid,text,text,text)'] LOOP
  definition:=pg_get_functiondef(signature::regprocedure);
  updated:=replace(definition,
    's.status IN (''active'',''trialing'')',
    's.status IN (''active'',''trialing'') AND (s.payment_provider IS DISTINCT FROM ''apple'' OR COALESCE(s.admin_override,false) OR s.current_period_end > now())');
  IF updated=definition THEN RAISE EXCEPTION 'Missing inherited entitlement guard in %',signature; END IF;
  IF signature='public.consume_invoice_quota()' THEN
   definition:=updated;
   updated:=replace(definition,
    'subscription.status IN (''active'',''trialing'')',
    'subscription.status IN (''active'',''trialing'') AND (subscription.payment_provider IS DISTINCT FROM ''apple'' OR COALESCE(subscription.admin_override,false) OR subscription.current_period_end > now())');
   IF updated=definition THEN RAISE EXCEPTION 'Missing personal entitlement guard'; END IF;
  END IF;
  EXECUTE updated;
 END LOOP;
END $$;
COMMIT;
