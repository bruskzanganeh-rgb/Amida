BEGIN;
-- Preserve the prior legacy PDF reference before a newer archive replaces it.
-- No invoice FK: references must survive invoice-row deletion until account cleanup.
CREATE TABLE public.invoice_legacy_archives (
 invoice_id uuid NOT NULL, file_path text NOT NULL,
 user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
 company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(invoice_id,file_path)
);
ALTER TABLE public.invoice_legacy_archives ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_legacy_archives FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.preserve_replaced_invoice_pdf()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE path text;
BEGIN
 IF OLD.pdf_url IS NOT NULL AND OLD.pdf_url IS DISTINCT FROM NEW.pdf_url THEN
  path:=public.receipt_reference_key(OLD.pdf_url);
  IF path IS NOT NULL AND path<>'' AND NOT EXISTS(SELECT 1 FROM public.invoice_mail_dispatches d WHERE d.archived_path=path) THEN
   INSERT INTO public.invoice_legacy_archives(invoice_id,file_path,user_id,company_id)
   VALUES(OLD.id,path,OLD.user_id,OLD.company_id) ON CONFLICT DO NOTHING;
  END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.preserve_replaced_invoice_pdf() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER preserve_replaced_invoice_pdf BEFORE UPDATE OF pdf_url ON public.invoices
 FOR EACH ROW EXECUTE FUNCTION public.preserve_replaced_invoice_pdf();
CREATE OR REPLACE FUNCTION public.storage_usage_bytes(p_user_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE total_bytes bigint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN
  RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM public.reconcile_stored_receipt_operations(p_user_id);
 PERFORM public.reconcile_stored_document_operations(p_user_id);
 SELECT coalesce(sum(bytes),0) INTO total_bytes FROM (
  SELECT file_size AS bytes FROM public.gig_attachments WHERE user_id=p_user_id
  UNION ALL
  SELECT file_size FROM public.expenses WHERE user_id=p_user_id AND attachment_url IS NOT NULL
  UNION ALL
  SELECT file_size FROM public.company_documents WHERE user_id=p_user_id
  UNION ALL
  SELECT (obj.metadata->>'size')::bigint FROM storage.objects obj
  WHERE obj.bucket_id='expenses' AND obj.metadata->>'size' ~ '^[0-9]+$'
  AND (
   EXISTS(SELECT 1 FROM public.invoice_legacy_archives legacy WHERE legacy.user_id=p_user_id AND legacy.file_path=obj.name)
   OR EXISTS(SELECT 1 FROM public.invoice_mail_dispatches d
    WHERE d.user_id=p_user_id AND d.archived_path=obj.name)
   OR EXISTS(SELECT 1 FROM public.invoices i WHERE i.user_id=p_user_id
    AND (public.receipt_reference_key(i.original_pdf_url)=obj.name
     OR (public.receipt_reference_key(i.pdf_url)=obj.name
      AND NOT EXISTS(SELECT 1 FROM public.invoice_mail_dispatches d WHERE d.archived_path=obj.name))))
  )
 ) files;
 RETURN total_bytes;
END $$;
CREATE OR REPLACE FUNCTION public.account_deletion_file_references(p_user_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; result jsonb; tbl text; foreign_scope boolean;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp() OR job.frozen_at IS NULL OR job.step<>0 THEN
  RAISE EXCEPTION 'Frozen deletion scope unavailable' USING ERRCODE='40001';
 END IF;
 -- A removed/migrated member may still own rows in another company. A user_id
 -- match must never authorize removal of that company's retained history.
 FOREACH tbl IN ARRAY ARRAY['clients','contacts','gigs','gig_dates','gig_attachments','gig_types','positions','invoices','invoice_lines','invoice_gigs','expenses','company_documents','account_external_operations','receipt_file_retirements','invoice_legacy_archives'] LOOP
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE user_id=$1 AND company_id IS NOT NULL AND company_id IS DISTINCT FROM $2)',tbl)
  INTO foreign_scope USING p_user_id,job.company_id;
  IF foreign_scope THEN RAISE EXCEPTION 'Cross-company history requires resolution' USING ERRCODE='42501'; END IF;
 END LOOP;
 -- Journal snapshots may outlive the invoice's latest PDF reference. Include
 -- every confirmed archive, scoped by the durable operation, not current membership.
 IF EXISTS(SELECT 1 FROM public.invoice_mail_dispatches d
  LEFT JOIN public.account_external_operations o ON o.id=d.operation_id
  WHERE d.archived_path IS NOT NULL
   AND (d.user_id=p_user_id OR o.company_id=job.company_id
    OR EXISTS(SELECT 1 FROM public.invoices i WHERE i.id=d.invoice_id AND i.company_id=job.company_id))
   AND (o.id IS NULL OR o.user_id<>d.user_id OR o.kind<>'mail')) THEN
  RAISE EXCEPTION 'Mail archive ownership requires resolution' USING ERRCODE='42501';
 END IF;
 WITH refs AS (
  SELECT 'expenses'::text bucket,d.archived_path value,(d.user_id=p_user_id OR o.company_id=job.company_id) candidate
   FROM public.invoice_mail_dispatches d JOIN public.account_external_operations o ON o.id=d.operation_id
  UNION ALL SELECT 'expenses',legacy.file_path,(legacy.user_id=p_user_id OR legacy.company_id=job.company_id) FROM public.invoice_legacy_archives legacy
  UNION ALL SELECT 'expenses'::text bucket,r.old_url value,(r.user_id=p_user_id OR r.company_id=job.company_id) candidate FROM public.receipt_file_retirements r WHERE r.removed_at IS NULL
  UNION ALL SELECT o.file_bucket bucket,o.file_path value,(o.user_id=p_user_id OR o.company_id=job.company_id) candidate FROM public.account_external_operations o WHERE o.kind='storage'
  UNION ALL SELECT 'expenses'::text bucket,e.attachment_url value,(e.user_id=p_user_id OR e.company_id=job.company_id) candidate FROM public.expenses e
  UNION ALL SELECT 'expenses',e.file_url,(e.user_id=p_user_id OR e.company_id=job.company_id) FROM public.expenses e
  UNION ALL SELECT 'expenses',i.original_pdf_url,(i.user_id=p_user_id OR i.company_id=job.company_id) FROM public.invoices i
  UNION ALL SELECT 'expenses',i.pdf_url,(i.user_id=p_user_id OR i.company_id=job.company_id) FROM public.invoices i
  UNION ALL SELECT 'company-documents',d.file_path,(d.user_id=p_user_id OR d.company_id=job.company_id) FROM public.company_documents d
  UNION ALL SELECT 'gig-attachments',a.file_path,(a.user_id=p_user_id OR a.company_id=job.company_id OR g.user_id=p_user_id OR g.company_id=job.company_id)
   FROM public.gig_attachments a JOIN public.gigs g ON g.id=a.gig_id
 )
 SELECT jsonb_build_object(
  'candidates',coalesce(jsonb_agg(jsonb_build_object('bucket',bucket,'value',value)) FILTER(WHERE candidate IS TRUE),'[]'::jsonb),
  'retained',coalesce(jsonb_agg(jsonb_build_object('bucket',bucket,'value',value)) FILTER(WHERE candidate IS NOT TRUE),'[]'::jsonb)
 ) INTO result FROM refs WHERE value IS NOT NULL AND value<>'';
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.account_deletion_file_references(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.account_deletion_file_references(uuid,uuid) TO service_role;
COMMIT;
