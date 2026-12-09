-- Authenticated invoice mail routes authorize the invoice before using this
-- server-only write. No browser role or invoice amount/identity grants change.
BEGIN;
GRANT UPDATE(status, sent_date, pdf_url) ON public.invoices TO service_role;
COMMIT;
