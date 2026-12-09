BEGIN;
ALTER TABLE public.account_external_operations ADD COLUMN upload_confirmed_at timestamptz;
CREATE FUNCTION public.confirm_external_receipt_upload(p_user_id uuid,p_operation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR op.kind<>'storage' OR op.state<>'active' OR op.file_bucket IS DISTINCT FROM 'expenses' OR op.file_path IS NULL THEN
  RAISE EXCEPTION 'Active receipt upload required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects obj WHERE obj.bucket_id='expenses' AND obj.name=op.file_path
  AND CASE WHEN obj.metadata->>'size' ~ '^[0-9]+$' THEN (obj.metadata->>'size')::numeric=op.reserved_bytes ELSE false END) THEN
  RAISE EXCEPTION 'Uploaded receipt could not be verified' USING ERRCODE='55000';
 END IF;
 UPDATE public.account_external_operations SET upload_confirmed_at=coalesce(upload_confirmed_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id=op.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.confirm_external_receipt_upload(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_external_receipt_upload(uuid,uuid) TO service_role;
COMMIT;
