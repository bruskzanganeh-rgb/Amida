BEGIN;
-- The existing company helper resolves public.company_members without qualification.
ALTER FUNCTION public.guard_invoice_creation_identity() SET search_path = public, pg_temp;
COMMIT;
