BEGIN;
ALTER TABLE public.account_external_operations ADD COLUMN file_bucket text, ADD COLUMN file_path text;
CREATE FUNCTION public.record_account_external_file(p_user_id uuid,p_operation_id uuid,p_company_id uuid,p_bucket text,p_path text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_bucket IS NULL OR p_bucket NOT IN ('expenses','gig-attachments','company-documents')
 OR p_path IS NULL OR p_path='' OR p_path LIKE '/%' OR p_path ~ '(^|/)\.\.(/|$)' OR p_path ~ '[[:cntrl:]]' THEN
  RAISE EXCEPTION 'Invalid file reference' USING ERRCODE='22023';
 END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR op.kind<>'storage' OR op.state<>'active' OR op.company_id IS DISTINCT FROM p_company_id THEN
  RAISE EXCEPTION 'Operation scope unavailable' USING ERRCODE='42501';
 END IF;
 IF op.file_path IS NOT NULL AND (op.file_path<>p_path OR op.file_bucket<>p_bucket) THEN
  RAISE EXCEPTION 'File reference already recorded' USING ERRCODE='22023';
 END IF;
 UPDATE public.account_external_operations SET file_bucket=p_bucket,file_path=p_path,updated_at=clock_timestamp() WHERE id=op.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_account_external_file(uuid,uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_account_external_file(uuid,uuid,uuid,text,text) TO service_role;
COMMIT;
