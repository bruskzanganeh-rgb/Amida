BEGIN;
-- Tokenless historical transactions may only refresh an existing account binding.
-- Keep the binding check and update under the same identity/account locks.
CREATE FUNCTION public.restore_verified_apple_subscription(p_user_id uuid,p_original_id text,p_signed_at bigint,p_patch jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing_id text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 IF p_original_id IS NULL OR p_original_id !~ '^[0-9]{1,40}$' THEN
  RAISE EXCEPTION 'Invalid original purchase';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('apple-subscription:'||p_original_id,0));
 SELECT apple_transaction_id INTO existing_id FROM public.subscriptions WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR existing_id IS DISTINCT FROM p_original_id THEN
  RAISE EXCEPTION 'Historical purchase is not linked to this account' USING ERRCODE='P0002';
 END IF;
 RETURN public.apply_verified_apple_subscription(p_user_id,p_original_id,p_signed_at,p_patch);
END $$;
REVOKE ALL ON FUNCTION public.restore_verified_apple_subscription(uuid,text,bigint,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.restore_verified_apple_subscription(uuid,text,bigint,jsonb) TO service_role;
COMMIT;
