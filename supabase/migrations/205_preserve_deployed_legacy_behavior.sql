BEGIN;
-- Match deployed behavior discovered through read-only schema inventory.
ALTER TABLE public.gigs ALTER COLUMN fee DROP NOT NULL;
CREATE OR REPLACE FUNCTION public.release_invoice_number_on_draft_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='public','pg_temp'
AS $$
BEGIN
 IF OLD.status='draft' AND OLD.company_id IS NOT NULL AND OLD.invoice_number IS NOT NULL THEN
  UPDATE public.companies SET next_invoice_number=OLD.invoice_number
  WHERE id=OLD.company_id AND next_invoice_number=OLD.invoice_number+1;
 END IF;
 RETURN OLD;
END;
$$;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='public.invoices'::regclass AND tgname='release_invoice_number_on_draft_delete' AND NOT tgisinternal) THEN
  CREATE TRIGGER release_invoice_number_on_draft_delete AFTER DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.release_invoice_number_on_draft_delete();
 END IF;
END $$;
COMMIT;
