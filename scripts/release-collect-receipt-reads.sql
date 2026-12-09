CREATE TEMP TABLE prior_gig_reads (
  reader uuid NOT NULL, company uuid NOT NULL, attachment uuid NOT NULL, gig uuid NOT NULL,
  object_id uuid NOT NULL, object_version text NOT NULL, object_name text NOT NULL,
  file_path text NOT NULL, PRIMARY KEY (reader, object_id, attachment)
) ON COMMIT DROP;
GRANT INSERT ON pg_temp.prior_gig_reads TO authenticated;

CREATE TEMP TABLE prior_document_reads (
  reader uuid NOT NULL, company uuid NOT NULL, document uuid NOT NULL,
  object_id uuid NOT NULL, object_version text NOT NULL, object_name text NOT NULL,
  file_path text NOT NULL, PRIMARY KEY (reader, object_id, document)
) ON COMMIT DROP;
GRANT INSERT ON pg_temp.prior_document_reads TO authenticated;

CREATE TEMP TABLE prior_receipt_reads (
  reader uuid NOT NULL, company uuid NOT NULL, expense uuid NOT NULL,
  object_id uuid NOT NULL, object_version text NOT NULL, object_name text NOT NULL,
  attachment_url text NOT NULL, PRIMARY KEY (reader, object_id, expense)
) ON COMMIT DROP;
GRANT INSERT ON pg_temp.prior_receipt_reads TO authenticated;

SELECT format($capture$
  SET LOCAL ROLE authenticated;
  SET LOCAL request.jwt.claim.sub = %L;
  SET LOCAL request.jwt.claims = %L;
  INSERT INTO pg_temp.prior_receipt_reads
  SELECT auth.uid(), e.company_id, e.id, o.id, o.version, o.name, e.attachment_url
  FROM public.expenses e JOIN storage.objects o
    ON o.bucket_id = 'expenses' AND (
      e.attachment_url = o.name OR
      split_part(e.attachment_url,'?',1) = %L || '/storage/v1/object/public/expenses/' || o.name
    )
  WHERE e.company_id = public.get_user_company_id() AND nullif(o.version,'') IS NOT NULL;
  INSERT INTO pg_temp.prior_document_reads
  SELECT auth.uid(), d.company_id, d.id, o.id, o.version, o.name, d.file_path
  FROM public.company_documents d JOIN storage.objects o
    ON o.bucket_id='company-documents' AND o.name=d.file_path
  WHERE d.company_id=public.get_user_company_id() AND nullif(o.version,'') IS NOT NULL;
  INSERT INTO pg_temp.prior_gig_reads
  SELECT auth.uid(),g.company_id,a.id,g.id,o.id,o.version,o.name,a.file_path
  FROM public.gig_attachments a JOIN public.gigs g ON g.id=a.gig_id
  JOIN storage.objects o ON o.bucket_id='gig-attachments' AND o.name=a.file_path
  WHERE g.company_id=public.get_user_company_id() AND nullif(o.version,'') IS NOT NULL;
  RESET ROLE;
$capture$, m.user_id, json_build_object('sub',m.user_id,'role','authenticated')::text, rtrim(:'origin','/'))
FROM (SELECT DISTINCT user_id FROM public.company_members WHERE user_id IS NOT NULL) m
\gexec
REVOKE INSERT ON pg_temp.prior_receipt_reads FROM authenticated;
REVOKE INSERT ON pg_temp.prior_document_reads FROM authenticated;
REVOKE INSERT ON pg_temp.prior_gig_reads FROM authenticated;
