-- Run after migration 246 using the committed pre-upgrade baseline.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO receipt_continuity.existing_reads
  (reader, company, expense, object_id, object_version, object_name, attachment_url)
SELECT p.reader,p.company,p.expense,p.object_id,p.object_version,p.object_name,p.attachment_url
FROM receipt_release_baseline.prior_reads p
JOIN public.expenses e ON e.id=p.expense AND e.company_id=p.company AND e.attachment_url=p.attachment_url
JOIN storage.objects o ON o.id=p.object_id AND o.version=p.object_version AND o.name=p.object_name AND o.bucket_id='expenses'
WHERE EXISTS (SELECT FROM public.company_members m WHERE m.user_id=p.reader AND m.company_id=p.company AND m.removed_at IS NULL)
ON CONFLICT DO NOTHING;
INSERT INTO receipt_continuity.document_reads
  (reader, company, document, object_id, object_version, object_name, file_path)
SELECT p.reader,p.company,p.document,p.object_id,p.object_version,p.object_name,p.file_path
FROM receipt_release_baseline.document_reads p
JOIN public.company_documents e ON e.id=p.document AND e.company_id=p.company AND e.file_path=p.file_path
JOIN storage.objects o ON o.id=p.object_id AND o.version=p.object_version AND o.name=p.object_name AND o.bucket_id='company-documents'
WHERE EXISTS (SELECT FROM public.company_members m WHERE m.user_id=p.reader AND m.company_id=p.company AND m.removed_at IS NULL)
ON CONFLICT DO NOTHING;
INSERT INTO receipt_continuity.gig_reads
  (reader, company, attachment, gig, object_id, object_version, object_name, file_path)
SELECT p.reader,p.company,p.attachment,p.gig,p.object_id,p.object_version,p.object_name,p.file_path
FROM receipt_release_baseline.gig_reads p
JOIN public.gig_attachments e ON e.id=p.attachment AND e.gig_id=p.gig AND e.company_id=p.company AND e.file_path=p.file_path
JOIN storage.objects o ON o.id=p.object_id AND o.version=p.object_version AND o.name=p.object_name AND o.bucket_id='gig-attachments'
WHERE EXISTS (SELECT FROM public.company_members m WHERE m.user_id=p.reader AND m.company_id=p.company AND m.removed_at IS NULL)
ON CONFLICT DO NOTHING;
COMMIT;
