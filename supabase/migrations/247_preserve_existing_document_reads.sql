BEGIN;
CREATE TABLE receipt_continuity.document_reads (
  reader uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company uuid NOT NULL,
  document uuid NOT NULL REFERENCES public.company_documents(id) ON DELETE CASCADE,
  object_id uuid NOT NULL REFERENCES storage.objects(id) ON DELETE CASCADE,
  object_version text NOT NULL CHECK (object_version <> ''),
  object_name text NOT NULL,
  file_path text NOT NULL,
  PRIMARY KEY (reader, object_id, document)
);
REVOKE ALL ON receipt_continuity.document_reads FROM PUBLIC, anon, authenticated;
GRANT SELECT ON receipt_continuity.document_reads TO authenticated;
ALTER TABLE receipt_continuity.document_reads ENABLE ROW LEVEL SECURITY;

-- The caller must still be able to read the linked document.
CREATE POLICY existing_reader ON receipt_continuity.document_reads FOR SELECT TO authenticated
USING (
  reader = (SELECT auth.uid())
  AND company = (SELECT public.get_user_company_id())
  AND EXISTS (
    SELECT FROM public.company_members m
    WHERE m.company_id = document_reads.company AND m.user_id = document_reads.reader AND m.removed_at IS NULL
  )
  AND EXISTS (
    SELECT FROM public.company_documents e
    WHERE e.id = document_reads.document AND e.company_id = document_reads.company
      AND e.file_path = document_reads.file_path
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
  OR (bucket_id = 'company-documents' AND EXISTS (
    SELECT FROM receipt_continuity.document_reads r
    WHERE r.reader = (SELECT auth.uid()) AND r.object_id = objects.id
      AND r.object_version = objects.version AND r.object_name = objects.name
  ))
);
COMMIT;
