BEGIN;
CREATE FUNCTION public.begin_abandoned_receipt_cleanup(p_user_id uuid,p_operation_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Operation unavailable' USING ERRCODE='42501'; END IF;
 -- An uncertain upload response is not enough: the upload must have finished.
 IF op.state<>'uncertain' OR op.kind<>'storage' OR op.file_bucket IS DISTINCT FROM 'expenses'
 OR op.file_path IS NULL OR op.upload_confirmed_at IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND company_id=op.company_id AND removed_at IS NULL) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('receipt:'||op.file_path,152));
 IF EXISTS(SELECT 1 FROM (
  SELECT attachment_url value FROM public.expenses UNION ALL SELECT file_url FROM public.expenses
  UNION ALL SELECT original_pdf_url FROM public.invoices UNION ALL SELECT pdf_url FROM public.invoices
  UNION ALL SELECT file_path FROM public.account_external_operations WHERE file_bucket='expenses' AND state<>'finished' AND id<>op.id
 ) refs WHERE public.receipt_reference_key(value)=op.file_path) THEN RETURN NULL; END IF;
 -- The existing reference trigger rejects any delayed save after this fence.
 INSERT INTO public.receipt_file_deletions(path) VALUES(op.file_path) ON CONFLICT DO NOTHING;
 RETURN op.file_path;
END $$;
CREATE FUNCTION public.finish_abandoned_receipt_cleanup(p_user_id uuid,p_operation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR op.file_bucket IS DISTINCT FROM 'expenses' OR op.upload_confirmed_at IS NULL THEN
  RAISE EXCEPTION 'Confirmed receipt upload required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.receipt_file_deletions WHERE path=op.file_path)
 OR EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='expenses' AND name=op.file_path) THEN RETURN false; END IF;
 UPDATE public.receipt_file_deletions SET removed_at=coalesce(removed_at,clock_timestamp()) WHERE path=op.file_path;
 UPDATE public.account_external_operations SET state='finished',updated_at=clock_timestamp() WHERE id=op.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.begin_abandoned_receipt_cleanup(uuid,uuid),public.finish_abandoned_receipt_cleanup(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_abandoned_receipt_cleanup(uuid,uuid),public.finish_abandoned_receipt_cleanup(uuid,uuid) TO service_role;
COMMIT;
