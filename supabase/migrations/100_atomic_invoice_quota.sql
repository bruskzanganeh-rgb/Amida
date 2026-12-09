BEGIN;
-- Billing/usage authority is server-owned; users retain visibility of their usage.
DROP POLICY IF EXISTS "Users own their usage" ON public.usage_tracking;
CREATE POLICY "Users read own usage" ON public.usage_tracking FOR SELECT TO authenticated USING(user_id=auth.uid());
CREATE OR REPLACE FUNCTION public.consume_invoice_quota()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 uid uuid:=auth.uid();
 membership public.company_members;
 subscription public.subscriptions;
 plan text:='free';
 raw_limit text;
 max_count bigint;
 usage_id uuid;
 utc_now timestamp:=timezone('UTC',now());
BEGIN
 IF uid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 SELECT * INTO STRICT membership FROM public.company_members WHERE user_id=uid AND removed_at IS NULL;
 SELECT * INTO subscription FROM public.subscriptions WHERE user_id=uid;
 IF subscription.status IN ('active','trialing') AND subscription.plan IN ('pro','team') THEN plan:=subscription.plan; END IF;
 -- Same legacy-member and inherited-owner rules as getEffectiveSubscription.
 IF subscription.plan='team' AND membership.role<>'owner' AND subscription.stripe_subscription_id IS NULL
  AND NOT COALESCE(subscription.admin_override,false) AND subscription.payment_provider IS DISTINCT FROM 'apple' THEN plan:='free'; END IF;
 IF membership.role='member' AND EXISTS(
  SELECT 1 FROM public.company_members m JOIN public.subscriptions s ON s.user_id=m.user_id AND s.company_id=m.company_id
  WHERE m.company_id=membership.company_id AND m.role='owner' AND m.removed_at IS NULL AND s.plan='team' AND s.status IN ('active','trialing')
 ) THEN plan:='team'; END IF;
 SELECT btrim(value) INTO raw_limit FROM public.platform_config WHERE key=plan||'_invoice_limit';
 IF raw_limit IS NULL OR raw_limit !~ '^[0-9]+$' THEN RAISE EXCEPTION 'Invoice limit unavailable' USING ERRCODE='22023'; END IF;
 max_count:=raw_limit::bigint;
 IF max_count>9007199254740991 THEN RAISE EXCEPTION 'Invalid invoice limit' USING ERRCODE='22023'; END IF;
 INSERT INTO public.usage_tracking(user_id,year,month,invoice_count)
 VALUES(uid,extract(year FROM utc_now)::int,extract(month FROM utc_now)::int,1)
 ON CONFLICT(user_id,year,month) DO UPDATE SET invoice_count=public.usage_tracking.invoice_count+1
 WHERE max_count=0 OR public.usage_tracking.invoice_count<max_count
 RETURNING id INTO usage_id;
 IF usage_id IS NULL THEN RAISE EXCEPTION 'Invoice limit reached' USING ERRCODE='P0001'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.consume_invoice_quota() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.consume_invoice_quota() TO authenticated;
-- Install the call inside the existing transaction, after replay detection and
-- validation but before numbering; any later failure rolls usage back as well.
DO $$ DECLARE definition text; BEGIN
 definition:=pg_get_functiondef('public.create_invoice_with_lines(jsonb,jsonb,uuid[],uuid)'::regprocedure);
 IF position('PERFORM public.consume_invoice_quota();' IN definition)=0 THEN
  definition:=replace(definition,'v.invoice_number := public.get_next_invoice_number(cid);','PERFORM public.consume_invoice_quota();'||chr(10)||' v.invoice_number := public.get_next_invoice_number(cid);');
  EXECUTE definition;
 END IF;
END $$;
COMMIT;
