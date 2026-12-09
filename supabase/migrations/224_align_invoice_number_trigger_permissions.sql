-- Match the deployed draft-number trigger's permissions after migration 205.
REVOKE ALL ON FUNCTION public.release_invoice_number_on_draft_delete() FROM PUBLIC, anon, authenticated;
