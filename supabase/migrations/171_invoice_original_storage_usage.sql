BEGIN;
-- Include actual imported original files, once per owner/key.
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
  UNION ALL
  SELECT (obj.metadata->>'size')::bigint FROM storage.objects obj
  WHERE obj.bucket_id='expenses' AND obj.metadata->>'size' ~ '^[0-9]+$'
  AND EXISTS(SELECT 1 FROM public.invoices i WHERE i.user_id=p_user_id
   AND public.receipt_reference_key(i.original_pdf_url)=obj.name)
 ) files;
 RETURN total_bytes;
END $$;
COMMIT;
