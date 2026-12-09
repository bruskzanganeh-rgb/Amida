BEGIN;
CREATE TABLE public.admin_setup_requests (
 id uuid PRIMARY KEY,
 admin_id uuid NOT NULL,
 email text NOT NULL,
 company_name text NOT NULL DEFAULT '',
 owner_user_id uuid,
 mode text NOT NULL CHECK(mode IN ('create','invite')),
 created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.admin_setup_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.admin_setup_requests FROM PUBLIC,anon,authenticated;
GRANT INSERT,SELECT ON public.admin_setup_requests TO service_role;
-- Recovery binds provider metadata to a server-written request, not to
-- user-editable metadata alone. Neither passwords nor invitation URLs are stored.
CREATE OR REPLACE FUNCTION public.admin_setup_recovery(p_admin_id uuid)
RETURNS TABLE(request_id uuid,user_id uuid,email text,company_name text,owner_user_id uuid,mode text,created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
 IF NOT public.is_admin(p_admin_id) THEN RAISE EXCEPTION 'Administrator required' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT r.id,u.id,r.email,r.company_name,r.owner_user_id,r.mode,r.created_at
 FROM public.admin_setup_requests r JOIN auth.users u
 ON u.raw_user_meta_data->>'amida_admin_request_id'=r.id::text AND lower(u.email)=lower(r.email)
 WHERE r.admin_id=p_admin_id AND NOT EXISTS(SELECT 1 FROM public.admin_user_setup_completions c WHERE c.user_id=u.id)
 ORDER BY r.created_at;
END $$;
REVOKE ALL ON FUNCTION public.admin_setup_recovery(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_setup_recovery(uuid) TO service_role;
COMMIT;
