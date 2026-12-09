BEGIN;
CREATE OR REPLACE FUNCTION public.begin_receipt_file_retirement(p_path text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_path IS NULL OR p_path='' OR p_path LIKE '/%' OR p_path ~ '(^|/)\.\.(/|$)' THEN RAISE EXCEPTION 'Invalid path' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('receipt:'||p_path,152));
 IF NOT EXISTS(SELECT 1 FROM public.receipt_file_retirements WHERE public.receipt_reference_key(old_url)=p_path) THEN
  RAISE EXCEPTION 'Retirement journal required' USING ERRCODE='42501';
 END IF;
 -- A historical row reference alone cannot authorize removing an unbound object.
 IF EXISTS (
   SELECT FROM storage.objects o
   WHERE o.bucket_id='expenses' AND o.name=p_path
     AND NOT EXISTS (
       SELECT FROM public.storage_object_companies b
       JOIN public.receipt_file_retirements r ON r.company_id=b.company_id
       WHERE b.object_id=o.id AND r.removed_at IS NULL
         AND public.receipt_reference_key(r.old_url)=p_path
     )
 ) THEN RETURN false; END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT attachment_url value FROM public.expenses UNION ALL SELECT file_url FROM public.expenses
  UNION ALL SELECT original_pdf_url FROM public.invoices UNION ALL SELECT pdf_url FROM public.invoices
  UNION ALL SELECT file_path FROM public.account_external_operations WHERE file_bucket='expenses' AND state<>'finished'
 ) refs WHERE public.receipt_reference_key(value)=p_path) THEN RETURN false; END IF;
 INSERT INTO public.receipt_file_deletions(path) VALUES(p_path) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
COMMIT;
