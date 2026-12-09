BEGIN;
CREATE OR REPLACE FUNCTION public.verified_legacy_original(p_invoice uuid, p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (
   SELECT FROM public.verified_legacy_invoice_originals v
   JOIN public.invoices i ON i.id = v.invoice_id AND i.company_id = v.company_id
   JOIN public.company_members m ON m.company_id = i.company_id AND m.user_id = auth.uid() AND m.removed_at IS NULL
   JOIN storage.objects o ON o.id = v.object_id AND o.version = v.object_version
   WHERE i.id = p_invoice AND i.user_id = auth.uid()
     AND o.name = p_path AND (
       (o.bucket_id = 'expenses' AND p_path LIKE 'invoices/%' AND public.receipt_reference_key(i.original_pdf_url) = p_path)
       OR (o.bucket_id = 'company-documents' AND i.original_pdf_url = p_path
           AND p_path ~* ('^' || i.user_id::text || '/invoices/[a-z0-9._-]+[.]pdf$'))
     )
 )
$$;
COMMIT;
