BEGIN;
CREATE OR REPLACE FUNCTION public.complete_member_setup(p_user_id uuid, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE mid uuid; account_email text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 SELECT email INTO account_email FROM auth.users WHERE id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL)>1 THEN
  RAISE EXCEPTION 'Ambiguous membership';
 END IF;
 SELECT id INTO mid FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL FOR UPDATE;
 IF mid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 IF p_payload ? 'full_name' THEN
  UPDATE public.company_members SET full_name=nullif(p_payload->>'full_name','') WHERE id=mid;
 END IF;
 INSERT INTO public.company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
 VALUES(p_user_id,'','','',coalesce(account_email,''),coalesce(p_payload->>'phone',''),'','SEK',true)
 ON CONFLICT(user_id) DO UPDATE SET
  phone=CASE WHEN p_payload ? 'phone' THEN p_payload->>'phone' ELSE company_settings.phone END,
  onboarding_completed=true;
 RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.complete_member_setup(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_member_setup(uuid,jsonb) TO service_role;
COMMIT;
