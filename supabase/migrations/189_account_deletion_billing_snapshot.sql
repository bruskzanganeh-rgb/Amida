BEGIN;
ALTER TABLE public.account_deletion_progress ADD COLUMN billing jsonb;
CREATE FUNCTION public.account_deletion_billing(p_user_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; snapshot jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp()
  OR job.frozen_at IS NULL OR job.step=4 THEN
  RAISE EXCEPTION 'Frozen billing scope unavailable' USING ERRCODE='40001';
 END IF;
 IF job.billing IS NULL THEN
  IF job.step<>0 THEN RAISE EXCEPTION 'Billing identity was not frozen before deletion' USING ERRCODE='40001'; END IF;
  IF EXISTS(SELECT 1 FROM public.subscriptions WHERE user_id=p_user_id AND company_id IS NOT NULL AND company_id IS DISTINCT FROM job.company_id) THEN
   RAISE EXCEPTION 'Cross-company billing requires resolution' USING ERRCODE='42501';
  END IF;
  SELECT jsonb_build_object('provider',payment_provider,'customerId',stripe_customer_id,
   'subscriptionId',stripe_subscription_id,'appleTransactionId',apple_transaction_id)
  INTO snapshot FROM public.subscriptions WHERE user_id=p_user_id;
  snapshot:=coalesce(snapshot,jsonb_build_object('provider','none','customerId',NULL,'subscriptionId',NULL,'appleTransactionId',NULL));
  UPDATE public.account_deletion_progress SET billing=snapshot WHERE user_id=p_user_id;
  RETURN snapshot;
 END IF;
 RETURN job.billing;
END $$;
REVOKE ALL ON FUNCTION public.account_deletion_billing(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.account_deletion_billing(uuid,uuid) TO service_role;
-- Both normal completion and receipt recovery clear the preserved identifiers.
CREATE FUNCTION public.clear_completed_deletion_billing()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.step=4 THEN NEW.billing:=NULL; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.clear_completed_deletion_billing() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER clear_completed_deletion_billing BEFORE UPDATE ON public.account_deletion_progress
FOR EACH ROW EXECUTE FUNCTION public.clear_completed_deletion_billing();
COMMIT;
