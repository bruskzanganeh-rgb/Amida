BEGIN;
ALTER TABLE public.gig_attachments ENABLE ROW LEVEL SECURITY;
-- Remove original migration-003 names missed by migration 079.
-- The scoped gig_att_* policies preserve authorized read/delete/upload.
DROP POLICY IF EXISTS "Allow authenticated reads" ON storage.objects;
DROP POLICY IF EXISTS "Allow authenticated deletes" ON storage.objects;
DROP POLICY IF EXISTS "Allow authenticated uploads" ON storage.objects;
COMMIT;
