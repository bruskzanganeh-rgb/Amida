BEGIN;
-- Recover only matching document metadata AND actual stored bytes, never by age.
CREATE FUNCTION public.confirm_external_document_upload(p_user_id uuid,p_operation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR op.kind<>'storage' OR op.state<>'active' OR op.file_bucket IS DISTINCT FROM 'company-documents' OR op.file_path IS NULL THEN
  RAISE EXCEPTION 'Active document upload required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM storage.objects obj WHERE obj.bucket_id='company-documents' AND obj.name=op.file_path
  AND CASE WHEN obj.metadata->>'size' ~ '^[0-9]+$' THEN (obj.metadata->>'size')::numeric=op.reserved_bytes ELSE false END) THEN
  RAISE EXCEPTION 'Uploaded document could not be verified' USING ERRCODE='55000';
 END IF;
 UPDATE public.account_external_operations SET upload_confirmed_at=coalesce(upload_confirmed_at,clock_timestamp()),updated_at=clock_timestamp() WHERE id=op.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.confirm_external_document_upload(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_external_document_upload(uuid,uuid) TO service_role;
CREATE FUNCTION public.reconcile_stored_document_operations(p_user_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reconciled integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
  SELECT op.id FROM public.account_external_operations op
  WHERE op.user_id=p_user_id AND op.kind='storage' AND op.state IN ('active','uncertain')
  AND op.file_bucket='company-documents' AND op.reserved_bytes>0
  AND EXISTS(SELECT 1 FROM public.company_members cm WHERE cm.user_id=p_user_id AND cm.company_id=op.company_id AND cm.removed_at IS NULL)
  AND EXISTS(SELECT 1 FROM public.company_documents e WHERE e.user_id=p_user_id AND e.company_id=op.company_id
   AND e.file_path=op.file_path AND e.file_size=op.reserved_bytes)
  AND EXISTS(SELECT 1 FROM storage.objects obj WHERE obj.bucket_id='company-documents' AND obj.name=op.file_path
   AND CASE WHEN obj.metadata->>'size' ~ '^[0-9]+$' THEN (obj.metadata->>'size')::numeric=op.reserved_bytes ELSE false END)
  ORDER BY op.created_at LIMIT 20 FOR UPDATE OF op SKIP LOCKED
 )
 UPDATE public.account_external_operations op SET state='finished',updated_at=clock_timestamp()
 FROM candidates c WHERE op.id=c.id;
 GET DIAGNOSTICS reconciled=ROW_COUNT;
 RETURN reconciled;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_stored_document_operations(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_stored_document_operations(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.storage_usage_bytes(p_user_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE total_bytes bigint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN
  RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM public.reconcile_stored_receipt_operations(p_user_id);
 PERFORM public.reconcile_stored_document_operations(p_user_id);
 SELECT coalesce(sum(bytes),0) INTO total_bytes FROM (
  SELECT file_size AS bytes FROM public.gig_attachments WHERE user_id=p_user_id
  UNION ALL
  SELECT file_size FROM public.expenses WHERE user_id=p_user_id AND attachment_url IS NOT NULL
  UNION ALL
  SELECT file_size FROM public.company_documents WHERE user_id=p_user_id
 ) files;
 RETURN total_bytes;
END $$;
COMMIT;
