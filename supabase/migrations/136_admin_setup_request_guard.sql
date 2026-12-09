BEGIN;
CREATE OR REPLACE FUNCTION public.register_admin_setup_request(
 p_request_id uuid, p_admin_id uuid, p_email text, p_company_name text,
 p_owner_user_id uuid, p_mode text
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.admin_setup_requests%ROWTYPE;
BEGIN
 IF NOT public.is_admin(p_admin_id) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 IF p_mode NOT IN ('create','invite') OR p_email IS NULL OR btrim(p_email)='' THEN
  RAISE EXCEPTION 'Invalid setup request' USING ERRCODE='22023';
 END IF;
 -- Serialize all administrators by normalized email. Never repeat an external
 -- auth call merely because its previous response was lost.
 PERFORM pg_advisory_xact_lock(hashtextextended(lower(btrim(p_email)),135));
 IF NOT EXISTS(SELECT 1 FROM public.admin_setup_requests WHERE id=p_request_id) THEN
  IF EXISTS(SELECT 1 FROM auth.users WHERE lower(email)=lower(btrim(p_email)))
   OR EXISTS(SELECT 1 FROM public.admin_setup_requests WHERE email=lower(btrim(p_email))) THEN
   RAISE EXCEPTION 'An account or unresolved setup request already exists; review recovery before retrying' USING ERRCODE='23505';
  END IF;
 END IF;
 INSERT INTO public.admin_setup_requests(id,admin_id,email,company_name,owner_user_id,mode)
 VALUES(p_request_id,p_admin_id,lower(btrim(p_email)),coalesce(p_company_name,''),p_owner_user_id,p_mode)
 ON CONFLICT(id) DO NOTHING;
 SELECT * INTO STRICT existing FROM public.admin_setup_requests WHERE id=p_request_id;
 IF existing.admin_id IS DISTINCT FROM p_admin_id OR existing.email IS DISTINCT FROM lower(btrim(p_email))
 OR existing.company_name IS DISTINCT FROM coalesce(p_company_name,'')
 OR existing.owner_user_id IS DISTINCT FROM p_owner_user_id OR existing.mode IS DISTINCT FROM p_mode THEN
  RAISE EXCEPTION 'Setup request does not match' USING ERRCODE='22023';
 END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.register_admin_setup_request(uuid,uuid,text,text,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.register_admin_setup_request(uuid,uuid,text,text,uuid,text) TO service_role;
CREATE OR REPLACE FUNCTION public.admin_setup_recovery(p_admin_id uuid)
RETURNS TABLE(request_id uuid,user_id uuid,email text,company_name text,owner_user_id uuid,mode text,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF NOT public.is_admin(p_admin_id) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT r.id,u.id,r.email,r.company_name,r.owner_user_id,r.mode,r.created_at
 FROM public.admin_setup_requests r LEFT JOIN auth.users u
 ON u.raw_user_meta_data->>'amida_admin_request_id'=r.id::text AND lower(u.email)=lower(r.email)
 WHERE r.admin_id=p_admin_id AND NOT EXISTS(SELECT 1 FROM public.admin_user_setup_completions c WHERE c.user_id=u.id)
 ORDER BY r.created_at;
END $$;
COMMIT;
