BEGIN;
CREATE TABLE public.onboarding_completions (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 payload_hash text NOT NULL,
 completed_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,company_id,payload_hash)
);
ALTER TABLE public.onboarding_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.onboarding_completions FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.complete_onboarding(p_user_id uuid,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 cid uuid; member_role text; owner boolean; fingerprint text; interest text;
 info jsonb:=p_payload->'company_info'; v public.companies%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(info) IS DISTINCT FROM 'object' THEN
  RAISE EXCEPTION 'Company information required' USING ERRCODE='22023';
 END IF;
 -- Serialize all completion attempts for this account, including first-company creation.
 PERFORM 1 FROM auth.users WHERE id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 IF (SELECT count(*) FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL)>1 THEN
  RAISE EXCEPTION 'Ambiguous membership';
 END IF;
 SELECT company_id,role INTO cid,member_role FROM public.company_members
  WHERE user_id=p_user_id AND removed_at IS NULL FOR UPDATE;
 IF cid IS NULL THEN
  INSERT INTO public.companies DEFAULT VALUES RETURNING id INTO cid;
  INSERT INTO public.company_members(company_id,user_id,role) VALUES(cid,p_user_id,'owner');
  member_role:='owner';
 END IF;
 fingerprint:=encode(sha256(convert_to(p_payload::text,'UTF8')),'hex');
 IF EXISTS(SELECT 1 FROM public.onboarding_completions WHERE user_id=p_user_id AND company_id=cid AND payload_hash=fingerprint) THEN
  RETURN jsonb_build_object('ok',true,'company_id',cid,'replayed',true);
 END IF;
 owner:=member_role='owner';
 interest:=CASE WHEN p_payload->>'locale'='sv' THEN 'Efter förfallodagen debiteras dröjsmålsränta med 10%' ELSE 'Late payment interest of 10% will be charged after due date' END;
 IF owner THEN
  SELECT * INTO STRICT v FROM public.companies WHERE id=cid FOR UPDATE;
  v:=jsonb_populate_record(v,info);
  UPDATE public.companies SET
    company_name=v.company_name,
    org_number=v.org_number,
    address=v.address,
    email=v.email,
    phone=v.phone,
    bank_account=v.bank_account,
    bankgiro=v.bankgiro,
    iban=v.iban,
    bic=v.bic,
    base_currency=v.base_currency,
    country_code=v.country_code,
    postal_code=v.postal_code,
    city=v.city,
    vat_registration_number=v.vat_registration_number,
    late_payment_interest_text=interest
  WHERE id=cid;
 END IF;
 IF nullif(p_payload->>'full_name','') IS NOT NULL THEN
  UPDATE public.company_members SET full_name=p_payload->>'full_name'
   WHERE user_id=p_user_id AND company_id=cid AND removed_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'Membership changed'; END IF;
 END IF;
 INSERT INTO public.company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
 VALUES(p_user_id,'','','','','','','SEK',false) ON CONFLICT(user_id) DO NOTHING;
 UPDATE public.company_settings SET
  company_name=coalesce(info->>'company_name',company_name),
  org_number=coalesce(info->>'org_number',org_number),
  address=coalesce(info->>'address',address),
  email=coalesce(info->>'email',email),
  phone=coalesce(info->>'phone',phone),
  bank_account=coalesce(info->>'bank_account',bank_account),
  base_currency=coalesce(info->>'base_currency',base_currency),
  country_code=coalesce(info->>'country_code',country_code),
  instruments_text=coalesce(p_payload->>'instruments_text',instruments_text),
  locale=coalesce(p_payload->>'locale',locale)
 WHERE user_id=p_user_id;
 IF p_payload ? 'category_ids' THEN
  DELETE FROM public.user_categories WHERE user_id=p_user_id;
  INSERT INTO public.user_categories(user_id,category_id)
   SELECT DISTINCT p_user_id,value::uuid FROM jsonb_array_elements_text(p_payload->'category_ids');
 END IF;
 IF owner THEN
  INSERT INTO public.gig_types(user_id,company_id,name,name_en,vat_rate,color)
   SELECT p_user_id,cid,x->>'name',coalesce(x->>'name_en',''),coalesce((x->>'vat_rate')::numeric,0),coalesce(x->>'color','#6b7280')
   FROM jsonb_array_elements(coalesce(p_payload->'gig_types','[]')) x;
  INSERT INTO public.positions(user_id,company_id,name,sort_order)
   SELECT p_user_id,cid,x->>'name',(x->>'sort_order')::integer
   FROM jsonb_array_elements(coalesce(p_payload->'positions','[]')) x;
 END IF;
 -- Existing paid subscriptions must never be downgraded by setup/retry.
 INSERT INTO public.subscriptions(user_id,company_id,plan,status)
  VALUES(p_user_id,cid,'free','active') ON CONFLICT(user_id) DO NOTHING;
 UPDATE public.company_settings SET onboarding_completed=true WHERE user_id=p_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Settings unavailable'; END IF;
 INSERT INTO public.onboarding_completions(user_id,company_id,payload_hash) VALUES(p_user_id,cid,fingerprint);
 RETURN jsonb_build_object('ok',true,'company_id',cid,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.complete_onboarding(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_onboarding(uuid,jsonb) TO service_role;
COMMIT;
