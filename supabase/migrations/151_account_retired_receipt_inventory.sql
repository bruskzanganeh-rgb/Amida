BEGIN;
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
 FOREACH tbl IN ARRAY ARRAY['clients','contacts','gigs','gig_dates','gig_attachments','gig_types','positions','invoices','invoice_lines','invoice_gigs','expenses','company_documents','account_external_operations','receipt_file_retirements'] LOOP
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE user_id=$1 AND company_id IS NOT NULL AND company_id IS DISTINCT FROM $2)',tbl)
  INTO foreign_scope USING p_user_id,job.company_id;
  IF foreign_scope THEN RAISE EXCEPTION 'Cross-company history requires resolution' USING ERRCODE='42501'; END IF;
 END LOOP;
 WITH refs AS (
  SELECT 'expenses'::text bucket,r.old_url value,(r.user_id=p_user_id OR r.company_id=job.company_id) candidate FROM public.receipt_file_retirements r WHERE r.removed_at IS NULL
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
