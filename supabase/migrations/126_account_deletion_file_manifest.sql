BEGIN;
ALTER TABLE public.account_deletion_progress ADD COLUMN files jsonb;

CREATE FUNCTION public.account_deletion_files(p_user_id uuid,p_token uuid,p_files jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; entry jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR job.lease_token IS DISTINCT FROM p_token OR p_token IS NULL OR job.lease_until<=clock_timestamp() OR job.step=4 THEN
  RAISE EXCEPTION 'Deletion progress lease changed' USING ERRCODE='40001';
 END IF;
 IF p_files IS NOT NULL THEN
  IF jsonb_typeof(p_files) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid file manifest' USING ERRCODE='22023'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(p_files) LOOP
   IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR (entry-'bucket'-'path')<>'{}'::jsonb OR
      jsonb_typeof(entry->'bucket') IS DISTINCT FROM 'string' OR jsonb_typeof(entry->'path') IS DISTINCT FROM 'string' OR
      entry->>'bucket' NOT IN ('expenses','gig-attachments','company-documents') OR
      entry->>'path'='' OR entry->>'path' ~ '(^/|//|(^|/)\.{1,2}(/|$)|[[:cntrl:]?\\#])' OR entry->>'path' ~ '^[A-Za-z][A-Za-z0-9+.-]*:' THEN
    RAISE EXCEPTION 'Invalid file reference' USING ERRCODE='22023';
   END IF;
  END LOOP;
  IF job.files IS NOT NULL AND job.files IS DISTINCT FROM p_files THEN RAISE EXCEPTION 'File manifest already frozen' USING ERRCODE='40001'; END IF;
  IF job.files IS NULL THEN
   IF job.step<>0 THEN RAISE EXCEPTION 'File manifest must precede deletion' USING ERRCODE='40001'; END IF;
   UPDATE public.account_deletion_progress SET files=p_files,updated_at=clock_timestamp() WHERE user_id=p_user_id;
   job.files:=p_files;
  END IF;
 END IF;
 RETURN jsonb_build_object('files',job.files,'step',job.step);
END $$;
REVOKE ALL ON FUNCTION public.account_deletion_files(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.account_deletion_files(uuid,uuid,jsonb) TO service_role;

CREATE OR REPLACE FUNCTION public.advance_account_deletion(p_user_id uuid,p_token uuid,p_expected_step smallint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE next_step smallint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_expected_step IS NULL OR p_expected_step NOT BETWEEN 0 AND 3 THEN RAISE EXCEPTION 'Invalid deletion step' USING ERRCODE='22023'; END IF;
 UPDATE public.account_deletion_progress SET step=step+1,updated_at=clock_timestamp(),
  files=CASE WHEN step=3 THEN NULL ELSE files END,
  lease_until=CASE WHEN step=3 THEN NULL ELSE clock_timestamp()+interval '5 minutes' END,
  lease_token=CASE WHEN step=3 THEN NULL ELSE lease_token END
 WHERE user_id=p_user_id AND lease_token=p_token AND step=p_expected_step AND lease_until>clock_timestamp() AND files IS NOT NULL
 RETURNING step INTO next_step;
 IF NOT FOUND THEN RAISE EXCEPTION 'Deletion lease, step or manifest unavailable' USING ERRCODE='40001'; END IF;
 RETURN jsonb_build_object('step',next_step,'completed',next_step=4);
END $$;
COMMIT;
