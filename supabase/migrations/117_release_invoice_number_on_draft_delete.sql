-- Give the invoice number back when the latest, never-sent invoice is deleted.
--
-- get_next_invoice_number() only ever counts up, so creating an invoice,
-- deleting it before sending and creating a new one left a hole in the number
-- series (#8 deleted -> next invoice became #9). An unsent draft has not left
-- the company, so its number can safely be reused.
--
-- The counter is only moved back when the deleted invoice is a draft AND holds
-- the most recently issued number. Sent/paid invoices and older drafts never
-- release their number, so a number a customer has seen is never handed out twice.
CREATE OR REPLACE FUNCTION release_invoice_number_on_draft_delete()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'draft' AND OLD.company_id IS NOT NULL AND OLD.invoice_number IS NOT NULL THEN
    UPDATE public.companies
    SET next_invoice_number = OLD.invoice_number
    WHERE id = OLD.company_id
      AND next_invoice_number = OLD.invoice_number + 1;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION release_invoice_number_on_draft_delete() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS release_invoice_number_on_draft_delete ON invoices;
CREATE TRIGGER release_invoice_number_on_draft_delete
  AFTER DELETE ON invoices
  FOR EACH ROW
  EXECUTE FUNCTION release_invoice_number_on_draft_delete();
