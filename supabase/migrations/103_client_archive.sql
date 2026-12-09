-- Archiving is reversible metadata. Existing references, history and RLS are unchanged.
ALTER TABLE public.clients ADD COLUMN IF NOT EXISTS archived_at timestamptz;
COMMENT ON COLUMN public.clients.archived_at IS
  'Hidden from new manual customer choices when set. Existing gigs, invoices, imports and history retain this client ID.';
-- Grant only this new field; existing company row policies still constrain access.
GRANT UPDATE (archived_at) ON public.clients TO authenticated;
