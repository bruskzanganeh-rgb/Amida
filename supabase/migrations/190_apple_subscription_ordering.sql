BEGIN;
ALTER TABLE public.subscriptions ADD COLUMN apple_event_signed_at bigint;
-- Only server-verified Apple data may enter this function. Lock both the Apple
-- subscription identity and the account row before checking or changing either.
CREATE FUNCTION public.apply_verified_apple_subscription(p_user_id uuid,p_original_id text,p_signed_at bigint,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s public.subscriptions%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_original_id IS NULL OR p_original_id !~ '^[0-9]{1,40}$' OR p_signed_at IS NULL OR p_signed_at<=0
  OR p_signed_at>extract(epoch FROM clock_timestamp())*1000+300000 OR jsonb_typeof(p_patch) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Invalid verified Apple event';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('apple-subscription:'||p_original_id,0));
 SELECT * INTO s FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Subscription account missing'; END IF;
 IF EXISTS(SELECT 1 FROM public.account_deletion_progress WHERE frozen_at IS NOT NULL AND step<4 AND (user_id=p_user_id OR company_id=s.company_id)) THEN
  RAISE EXCEPTION 'Account deletion in progress';
 END IF;
 IF EXISTS(SELECT 1 FROM public.subscriptions WHERE apple_transaction_id=p_original_id AND user_id<>p_user_id) THEN
  RAISE EXCEPTION 'Apple subscription belongs to another account' USING ERRCODE='42501';
 END IF;
 IF s.admin_override OR s.stripe_subscription_id IS NOT NULL OR (s.apple_transaction_id IS NOT NULL AND s.apple_transaction_id<>p_original_id) THEN
  RAISE EXCEPTION 'Existing billing identity requires reconciliation' USING ERRCODE='42501';
 END IF;
 IF s.apple_event_signed_at IS NOT NULL AND p_signed_at<=s.apple_event_signed_at THEN
  RETURN jsonb_build_object('applied',false,'stale',true);
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('plan','status','apple_product_id','current_period_start','current_period_end','cancel_at_period_end','pending_plan')) THEN
  RAISE EXCEPTION 'Unsupported Apple update';
 END IF;
 IF p_patch ? 'plan' AND p_patch->>'plan' NOT IN ('free','pro','team') THEN RAISE EXCEPTION 'Unknown plan'; END IF;
 UPDATE public.subscriptions SET
  payment_provider='apple',apple_transaction_id=p_original_id,apple_event_signed_at=p_signed_at,
  plan=CASE WHEN p_patch ? 'plan' THEN p_patch->>'plan' ELSE plan END,
  status=CASE WHEN p_patch ? 'status' THEN p_patch->>'status' ELSE status END,
  apple_product_id=CASE WHEN p_patch ? 'apple_product_id' THEN p_patch->>'apple_product_id' ELSE apple_product_id END,
  current_period_start=CASE WHEN p_patch ? 'current_period_start' THEN (p_patch->>'current_period_start')::timestamptz ELSE current_period_start END,
  current_period_end=CASE WHEN p_patch ? 'current_period_end' THEN (p_patch->>'current_period_end')::timestamptz ELSE current_period_end END,
  cancel_at_period_end=CASE WHEN p_patch ? 'cancel_at_period_end' THEN (p_patch->>'cancel_at_period_end')::boolean ELSE cancel_at_period_end END,
  pending_plan=CASE WHEN p_patch ? 'pending_plan' THEN p_patch->>'pending_plan' ELSE pending_plan END
 WHERE user_id=p_user_id;
 RETURN jsonb_build_object('applied',true,'stale',false);
END $$;
REVOKE ALL ON FUNCTION public.apply_verified_apple_subscription(uuid,text,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.apply_verified_apple_subscription(uuid,text,bigint,jsonb) TO service_role;
COMMIT;
