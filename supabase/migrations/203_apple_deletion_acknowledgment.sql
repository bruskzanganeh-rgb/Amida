BEGIN;
-- Records informed account deletion, not Apple subscription cancellation.
-- Only a server request with an explicit confirmation may create this marker.
CREATE FUNCTION public.acknowledge_apple_account_deletion(p_user_id uuid,p_token uuid,p_confirmed boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; snapshot jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp()
  OR job.frozen_at IS NULL OR job.step=4 THEN RAISE EXCEPTION 'Frozen deletion lease required' USING ERRCODE='40001'; END IF;
 snapshot:=job.billing;
 IF snapshot IS NULL OR snapshot->>'provider' IS DISTINCT FROM 'apple'
  OR snapshot->>'customerId' IS NOT NULL OR snapshot->>'subscriptionId' IS NOT NULL
  OR nullif(snapshot->>'appleTransactionId','') IS NULL THEN
  RAISE EXCEPTION 'Unambiguous frozen Apple identity required' USING ERRCODE='42501';
 END IF;
 IF snapshot->>'appleBillingAcknowledged'='true' THEN RETURN snapshot; END IF;
 IF p_confirmed IS DISTINCT FROM true OR job.step<>0 THEN
  RAISE EXCEPTION 'Explicit Apple billing acknowledgment required' USING ERRCODE='42501';
 END IF;
 snapshot:=snapshot||jsonb_build_object('appleBillingAcknowledged',true);
 UPDATE public.account_deletion_progress SET billing=snapshot,updated_at=clock_timestamp() WHERE user_id=p_user_id;
 RETURN snapshot;
END $$;
REVOKE ALL ON FUNCTION public.acknowledge_apple_account_deletion(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.acknowledge_apple_account_deletion(uuid,uuid,boolean) TO service_role;
COMMIT;
