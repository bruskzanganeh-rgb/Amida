BEGIN;
-- Historical paths can have been reused. Populate only after checking the actual
-- original against independent evidence. A row reference alone is insufficient.
CREATE TABLE public.verified_legacy_invoice_originals (
  invoice_id uuid PRIMARY KEY REFERENCES public.invoices(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  object_id uuid NOT NULL REFERENCES storage.objects(id) ON DELETE CASCADE,
  object_version text NOT NULL CHECK (object_version <> ''),
  verified_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.verified_legacy_invoice_originals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.verified_legacy_invoice_originals FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.verified_legacy_original(p_invoice uuid, p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (
   SELECT FROM public.verified_legacy_invoice_originals v
   JOIN public.invoices i ON i.id = v.invoice_id AND i.company_id = v.company_id
   JOIN public.company_members m ON m.company_id = i.company_id AND m.user_id = auth.uid() AND m.removed_at IS NULL
   JOIN storage.objects o ON o.id = v.object_id AND o.version = v.object_version
   WHERE i.id = p_invoice AND i.user_id = auth.uid() AND o.bucket_id = 'expenses'
     AND o.name = p_path AND public.receipt_reference_key(i.original_pdf_url) = p_path
 )
$$;
REVOKE ALL ON FUNCTION public.verified_legacy_original(uuid,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.verified_legacy_original(uuid,text) TO authenticated;
COMMIT;
