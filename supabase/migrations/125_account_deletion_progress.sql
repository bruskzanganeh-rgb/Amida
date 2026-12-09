BEGIN;
-- Service-only progress survives auth deletion, so a lost final response is recoverable.
-- No email, password, payment credentials, or document content is stored here.
CREATE TABLE public.account_deletion_progress (
 user_id uuid PRIMARY KEY,
 step smallint NOT NULL DEFAULT 0 CHECK(step BETWEEN 0 AND 4),
 lease_token uuid,
 lease_until timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.account_deletion_progress ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_progress FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.claim_account_deletion(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; token uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_user_id IS NULL THEN RAISE EXCEPTION 'Account required' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.account_deletion_progress WHERE user_id=p_user_id) THEN
  IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
  INSERT INTO public.account_deletion_progress(user_id) VALUES(p_user_id) ON CONFLICT DO NOTHING;
 END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF job.step=4 THEN RETURN jsonb_build_object('completed',true,'step',4); END IF;
 IF job.lease_until>clock_timestamp() THEN RETURN jsonb_build_object('busy',true,'step',job.step); END IF;
 token:=gen_random_uuid();
 UPDATE public.account_deletion_progress SET lease_token=token,lease_until=clock_timestamp()+interval '5 minutes',updated_at=clock_timestamp() WHERE user_id=p_user_id;
 RETURN jsonb_build_object('step',job.step,'lease_token',token,'completed',false,'busy',false);
END $$;

CREATE FUNCTION public.advance_account_deletion(p_user_id uuid,p_token uuid,p_expected_step smallint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE next_step smallint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_expected_step IS NULL OR p_expected_step NOT BETWEEN 0 AND 3 THEN RAISE EXCEPTION 'Invalid deletion step' USING ERRCODE='22023'; END IF;
 UPDATE public.account_deletion_progress SET step=step+1,updated_at=clock_timestamp(),
  lease_until=CASE WHEN step=3 THEN NULL ELSE clock_timestamp()+interval '5 minutes' END,
  lease_token=CASE WHEN step=3 THEN NULL ELSE lease_token END
 WHERE user_id=p_user_id AND lease_token=p_token AND step=p_expected_step AND lease_until>clock_timestamp()
 RETURNING step INTO next_step;
 IF NOT FOUND THEN RAISE EXCEPTION 'Deletion progress lease or step changed' USING ERRCODE='40001'; END IF;
 RETURN jsonb_build_object('step',next_step,'completed',next_step=4);
END $$;
REVOKE ALL ON FUNCTION public.claim_account_deletion(uuid), public.advance_account_deletion(uuid,uuid,smallint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_account_deletion(uuid), public.advance_account_deletion(uuid,uuid,smallint) TO service_role;
COMMIT;
