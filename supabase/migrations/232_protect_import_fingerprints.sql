BEGIN;

-- The original fingerprint identifies the first successful import even after
-- ordinary edits. Enforce that invariant independently of legacy table grants.
CREATE FUNCTION public.preserve_import_fingerprint() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NEW.import_fingerprint IS DISTINCT FROM OLD.import_fingerprint THEN
    RAISE EXCEPTION 'Import fingerprint cannot be changed' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.preserve_import_fingerprint() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER preserve_import_fingerprint BEFORE UPDATE ON public.company_documents
FOR EACH ROW EXECUTE FUNCTION public.preserve_import_fingerprint();
CREATE TRIGGER preserve_import_fingerprint BEFORE UPDATE ON public.expenses
FOR EACH ROW EXECUTE FUNCTION public.preserve_import_fingerprint();
CREATE TRIGGER preserve_import_fingerprint BEFORE UPDATE ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.preserve_import_fingerprint();

COMMIT;
