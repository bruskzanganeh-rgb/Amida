BEGIN;
CREATE OR REPLACE FUNCTION public.begin_account_external_operation(p_user_id uuid,p_kind text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cid uuid; lock_key text; operation_id uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 SELECT company_id INTO cid FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL;
 FOR lock_key IN SELECT value FROM unnest(ARRAY['user:'||p_user_id::text,'company:'||cid::text]) value WHERE value IS NOT NULL ORDER BY value LOOP
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(lock_key,138));
 END LOOP;
 -- Re-read after waiting for locks: membership may have changed meanwhile.
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id)
 OR EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NOT NULL) THEN
  RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
 END IF;
 IF (SELECT company_id FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL) IS DISTINCT FROM cid THEN
  RAISE EXCEPTION 'Company membership changed; retry the operation' USING ERRCODE='40001';
 END IF;
 IF EXISTS(SELECT 1 FROM public.account_deletion_progress WHERE frozen_at IS NOT NULL AND step<4 AND (user_id=p_user_id OR company_id=cid)) THEN
  RAISE EXCEPTION 'Account deletion is in progress' USING ERRCODE='55000';
 END IF;
 INSERT INTO public.account_external_operations(user_id,company_id,kind) VALUES(p_user_id,cid,p_kind) RETURNING id INTO operation_id;
 RETURN operation_id;
END $$;
COMMIT;
