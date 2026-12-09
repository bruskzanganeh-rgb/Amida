BEGIN;
CREATE TABLE public.account_external_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, company_id uuid,
 kind text NOT NULL CHECK(kind IN ('storage','billing','mail')),
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','uncertain','finished')),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_external_operations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_external_operations FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX account_external_operations_unfinished ON public.account_external_operations(user_id,company_id) WHERE state<>'finished';
CREATE FUNCTION public.begin_account_external_operation(p_user_id uuid,p_kind text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cid uuid; lock_key text; operation_id uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 SELECT company_id INTO cid FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL;
 FOR lock_key IN SELECT value FROM unnest(ARRAY['user:'||p_user_id::text,'company:'||cid::text]) value WHERE value IS NOT NULL ORDER BY value LOOP
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(lock_key,138));
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.account_deletion_progress WHERE frozen_at IS NOT NULL AND step<4 AND (user_id=p_user_id OR company_id=cid)) THEN
  RAISE EXCEPTION 'Account deletion is in progress' USING ERRCODE='55000';
 END IF;
 INSERT INTO public.account_external_operations(user_id,company_id,kind) VALUES(p_user_id,cid,p_kind) RETURNING id INTO operation_id;
 RETURN operation_id;
END $$;
CREATE FUNCTION public.finish_account_external_operation(p_user_id uuid,p_operation_id uuid,p_confirmed boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_confirmed IS NULL THEN RAISE EXCEPTION 'Outcome required' USING ERRCODE='22023'; END IF;
 UPDATE public.account_external_operations SET state=CASE WHEN state='finished' OR p_confirmed THEN 'finished' ELSE 'uncertain' END,updated_at=clock_timestamp()
 WHERE id=p_operation_id AND user_id=p_user_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Operation unavailable' USING ERRCODE='42501'; END IF;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.begin_account_external_operation(uuid,text), public.finish_account_external_operation(uuid,uuid,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_account_external_operation(uuid,text), public.finish_account_external_operation(uuid,uuid,boolean) TO service_role;
COMMIT;
