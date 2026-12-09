BEGIN;

-- Release imports the pre-upgrade read snapshot as a privileged database role.
-- An empty snapshot grants no access. Normal uploads continue to use their binding.
CREATE SCHEMA receipt_continuity;
REVOKE ALL ON SCHEMA receipt_continuity FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA receipt_continuity TO authenticated;

CREATE TABLE receipt_continuity.existing_reads (
  reader uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company uuid NOT NULL,
  expense uuid NOT NULL REFERENCES public.expenses(id) ON DELETE CASCADE,
  object_id uuid NOT NULL REFERENCES storage.objects(id) ON DELETE CASCADE,
  object_version text NOT NULL CHECK (object_version <> ''),
  object_name text NOT NULL,
  attachment_url text NOT NULL,
  PRIMARY KEY (reader, object_id, expense)
);
REVOKE ALL ON receipt_continuity.existing_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT ON receipt_continuity.existing_reads TO authenticated;
ALTER TABLE receipt_continuity.existing_reads ENABLE ROW LEVEL SECURITY;

-- The caller's expense policy determines visibility. is_private records who paid.
CREATE POLICY existing_reader ON receipt_continuity.existing_reads FOR SELECT TO authenticated
USING (
  reader = (SELECT auth.uid())
  AND company = (SELECT public.get_user_company_id())
  AND EXISTS (
    SELECT FROM public.company_members m
    WHERE m.company_id = existing_reads.company AND m.user_id = existing_reads.reader AND m.removed_at IS NULL
  )
  AND EXISTS (
    SELECT FROM public.expenses e
    WHERE e.id = existing_reads.expense AND e.company_id = existing_reads.company
      AND e.attachment_url = existing_reads.attachment_url
  )
);

ALTER POLICY require_bound_file_read ON storage.objects USING (
  bucket_id NOT IN ('expenses', 'gig-attachments', 'company-documents')
  OR public.current_company_owns_storage_object(id)
  OR (bucket_id = 'expenses' AND EXISTS (
    SELECT FROM receipt_continuity.existing_reads r
    WHERE r.reader = (SELECT auth.uid()) AND r.object_id = objects.id
      AND r.object_version = objects.version AND r.object_name = objects.name
  ))
);
COMMIT;
