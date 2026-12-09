BEGIN;
-- Only a confirmed operation spanning this object's creation is evidence for
-- a historical server upload. A later object at the same path is a new file.
WITH confirmed AS (
  SELECT o.id, array_agg(DISTINCT op.company_id) AS companies
  FROM storage.objects o
  JOIN public.account_external_operations op
    ON op.file_bucket = o.bucket_id AND op.file_path = o.name
  WHERE o.bucket_id IN ('expenses', 'company-documents', 'gig-attachments')
    AND nullif(o.owner_id,'') IS NULL
    AND op.kind = 'storage' AND op.company_id IS NOT NULL
    AND o.created_at BETWEEN op.created_at AND op.upload_confirmed_at
    AND CASE WHEN o.metadata->>'size' ~ '^[0-9]+$'
             THEN (o.metadata->>'size')::numeric = op.reserved_bytes ELSE false END
  GROUP BY o.id
)
INSERT INTO public.storage_object_companies(object_id,company_id)
SELECT c.id, company.id FROM confirmed c
JOIN public.companies company ON company.id = c.companies[1]
WHERE cardinality(c.companies)=1
ON CONFLICT (object_id) DO NOTHING;
COMMIT;
