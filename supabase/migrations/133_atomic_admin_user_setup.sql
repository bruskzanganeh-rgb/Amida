BEGIN;
CREATE TABLE public.admin_user_setup_completions (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 admin_id uuid NOT NULL,
 owner_user_id uuid,
 email text NOT NULL,
 company_name text NOT NULL,
 completed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_user_setup_completions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_user_setup_completions FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.complete_admin_user_setup(
 p_admin_id uuid,p_user_id uuid,p_email text,p_company_name text,p_owner_user_id uuid DEFAULT NULL
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 existing public.admin_user_setup_completions;
 cid uuid;
 cname text:=COALESCE(p_company_name,'');
 owner_plan public.subscription_plan;
 target_email text;
BEGIN
 IF p_admin_id IS NULL OR NOT public.is_admin(p_admin_id) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 SELECT email INTO target_email FROM auth.users WHERE id=p_user_id FOR UPDATE;
 IF NOT FOUND OR lower(target_email) IS DISTINCT FROM lower(p_email) THEN RAISE EXCEPTION 'Authentication identity mismatch' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM public.admin_user_setup_completions WHERE user_id=p_user_id;
 IF FOUND THEN
  IF existing.admin_id<>p_admin_id OR existing.owner_user_id IS DISTINCT FROM p_owner_user_id OR existing.email IS DISTINCT FROM lower(p_email) OR existing.company_name IS DISTINCT FROM COALESCE(p_company_name,'') THEN
   RAISE EXCEPTION 'Setup request changed' USING ERRCODE='22023';
  END IF;
  RETURN true;
 END IF;
 IF EXISTS(SELECT 1 FROM public.company_settings WHERE user_id=p_user_id)
 OR EXISTS(SELECT 1 FROM public.subscriptions WHERE user_id=p_user_id)
 OR EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id) THEN
  RAISE EXCEPTION 'Existing account requires review; no data overwritten' USING ERRCODE='23505';
 END IF;
 IF p_owner_user_id IS NOT NULL THEN
  SELECT m.company_id,c.company_name INTO cid,cname FROM public.company_members m JOIN public.companies c ON c.id=m.company_id
   WHERE m.user_id=p_owner_user_id AND m.role='owner' AND m.removed_at IS NULL FOR SHARE OF m,c;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active company owner required' USING ERRCODE='42501'; END IF;
  SELECT plan INTO owner_plan FROM public.subscriptions WHERE user_id=p_owner_user_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Owner subscription unavailable' USING ERRCODE='22023'; END IF;
 END IF;
 INSERT INTO public.company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
 VALUES(p_user_id,cname,'','',p_email,'','','SEK',false);
 IF cid IS NOT NULL THEN
  INSERT INTO public.company_members(company_id,user_id,role) VALUES(cid,p_user_id,'member');
 END IF;
 INSERT INTO public.subscriptions(user_id,plan,status,company_id) VALUES(p_user_id,COALESCE(owner_plan,'free'::public.subscription_plan),'active',cid);
 INSERT INTO public.admin_user_setup_completions(user_id,admin_id,owner_user_id,email,company_name)
 VALUES(p_user_id,p_admin_id,p_owner_user_id,lower(p_email),COALESCE(p_company_name,''));
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.complete_admin_user_setup(uuid,uuid,text,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_admin_user_setup(uuid,uuid,text,text,uuid) TO service_role;
COMMIT;
