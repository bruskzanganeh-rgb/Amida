BEGIN;
ALTER TABLE public.verified_legacy_invoice_originals ADD COLUMN content_sha256 text
  CHECK (content_sha256 ~ '^[0-9a-f]{64}$');
CREATE FUNCTION public.legacy_original_digest(p_invoice uuid, p_path text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT v.content_sha256 FROM public.verified_legacy_invoice_originals v
 WHERE v.invoice_id = p_invoice AND public.verified_legacy_original(p_invoice, p_path)
$$;
REVOKE ALL ON FUNCTION public.legacy_original_digest(uuid,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.legacy_original_digest(uuid,text) TO authenticated;
COMMIT;
