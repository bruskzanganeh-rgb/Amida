-- Restore the existing document delete action on schema-only installations.
-- This grants the operation, not row access: existing tenant RLS and account
-- deletion freeze triggers continue to decide which documents can be removed.
GRANT DELETE ON public.company_documents TO authenticated;
