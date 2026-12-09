BEGIN;
CREATE OR REPLACE FUNCTION public.freeze_account_deletion(p_user_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; cid uuid; member_role text; lock_key text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT company_id,role INTO cid,member_role FROM public.company_members WHERE user_id=p_user_id;
 -- Historical/removed memberships also matter: never silently erase shared history.
 IF cid IS NOT NULL AND (member_role<>'owner' OR EXISTS(SELECT 1 FROM public.company_members WHERE company_id=cid AND user_id<>p_user_id)) THEN
  RAISE EXCEPTION 'Shared company history requires resolution' USING ERRCODE='42501';
 END IF;
 FOR lock_key IN SELECT value FROM unnest(ARRAY['user:'||p_user_id::text,'company:'||cid::text]) value WHERE value IS NOT NULL ORDER BY value LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(lock_key,138));
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND (company_id IS DISTINCT FROM cid OR role<>'owner' OR removed_at IS NOT NULL))
 OR (cid IS NOT NULL AND EXISTS(SELECT 1 FROM public.company_members WHERE company_id=cid AND user_id<>p_user_id)) THEN
  RAISE EXCEPTION 'Company membership changed' USING ERRCODE='40001';
 END IF;
 IF EXISTS(SELECT 1 FROM public.account_external_operations WHERE state<>'finished' AND (user_id=p_user_id OR company_id=cid)) THEN
  RAISE EXCEPTION 'External operation is active or unconfirmed' USING ERRCODE='55000';
 END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp() OR job.step<>0 THEN
  RAISE EXCEPTION 'Deletion lease unavailable' USING ERRCODE='40001';
 END IF;
 IF job.frozen_at IS NOT NULL AND job.company_id IS DISTINCT FROM cid THEN RAISE EXCEPTION 'Deletion scope changed' USING ERRCODE='40001'; END IF;
 UPDATE public.account_deletion_progress SET frozen_at=coalesce(frozen_at,clock_timestamp()),company_id=cid WHERE user_id=p_user_id;
 RETURN jsonb_build_object('frozen',true,'company_id',cid);
END $$;
COMMIT;
