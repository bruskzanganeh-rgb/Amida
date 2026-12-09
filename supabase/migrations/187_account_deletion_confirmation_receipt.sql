BEGIN;
ALTER TABLE public.account_deletion_progress ADD COLUMN purged_at timestamptz;
CREATE OR REPLACE FUNCTION public.purge_account_deletion_data(p_user_id uuid,p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; tbl text; foreign_scope boolean; gig_ids uuid[]; invoice_ids uuid[]; client_ids uuid[]; link record;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp()
 OR job.step<>3 OR job.frozen_at IS NULL OR job.files IS NULL THEN
  RAISE EXCEPTION 'Deletion cleanup is not authorized' USING ERRCODE='40001';
 END IF;
 IF EXISTS(SELECT 1 FROM public.company_members WHERE (user_id=p_user_id AND (role<>'owner' OR removed_at IS NOT NULL OR company_id IS DISTINCT FROM job.company_id))
  OR (company_id=job.company_id AND user_id<>p_user_id)) THEN
  RAISE EXCEPTION 'Shared company history requires resolution' USING ERRCODE='42501';
 END IF;
 FOREACH tbl IN ARRAY ARRAY['clients','contacts','gigs','gig_dates','gig_attachments','gig_types','positions','invoices','invoice_lines','invoice_gigs','expenses','company_documents','subscriptions','account_external_operations','receipt_file_retirements'] LOOP
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE user_id=$1 AND company_id IS NOT NULL AND company_id IS DISTINCT FROM $2)',tbl)
  INTO foreign_scope USING p_user_id,job.company_id;
  IF foreign_scope THEN RAISE EXCEPTION 'Cross-company history requires resolution' USING ERRCODE='42501'; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.company_invitations WHERE invited_by=p_user_id AND company_id IS DISTINCT FROM job.company_id) THEN
  RAISE EXCEPTION 'Invitations in another company require resolution' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(array_agg(id),'{}') INTO gig_ids FROM public.gigs WHERE user_id=p_user_id OR company_id=job.company_id;
 SELECT coalesce(array_agg(id),'{}') INTO invoice_ids FROM public.invoices WHERE user_id=p_user_id OR company_id=job.company_id;
 SELECT coalesce(array_agg(id),'{}') INTO client_ids FROM public.clients WHERE user_id=p_user_id OR company_id=job.company_id;
 -- A cascade or SET NULL must not mutate retained rows owned by another user/company.
 FOR link IN SELECT * FROM (VALUES
  ('contacts','client_id','client'),('gigs','client_id','client'),('invoices','client_id','client'),
  ('expenses','gig_id','gig'),('gig_attachments','gig_id','gig'),('gig_dates','gig_id','gig'),('invoice_gigs','gig_id','gig'),('invoices','gig_id','gig'),
  ('gig_attachments','invoice_id','invoice'),('invoice_gigs','invoice_id','invoice'),('invoice_lines','invoice_id','invoice'),('invoice_creation_requests','invoice_id','invoice')
 ) AS links(table_name,column_name,parent) LOOP
  EXECUTE format('SELECT EXISTS(SELECT 1 FROM public.%I WHERE %I=ANY($1) AND ((company_id IS NOT NULL AND company_id IS DISTINCT FROM $3) OR (user_id IS NOT NULL AND user_id<>$2 AND (company_id IS NULL OR company_id IS DISTINCT FROM $3))))',link.table_name,link.column_name)
  INTO foreign_scope USING CASE link.parent WHEN 'client' THEN client_ids WHEN 'gig' THEN gig_ids ELSE invoice_ids END,p_user_id,job.company_id;
  IF foreign_scope THEN RAISE EXCEPTION 'Retained history references this account' USING ERRCODE='42501'; END IF;
 END LOOP;
 -- Position deletion uses SET NULL; a restrictive type FK is also checked
 -- before any mutation so retained gigs are never silently changed.
 IF EXISTS(SELECT 1 FROM public.gigs g LEFT JOIN public.positions p ON p.id=g.position_id LEFT JOIN public.gig_types t ON t.id=g.gig_type_id
  WHERE ((p.user_id=p_user_id OR p.company_id=job.company_id) OR (t.user_id=p_user_id OR t.company_id=job.company_id))
  AND ((g.company_id IS NOT NULL AND g.company_id IS DISTINCT FROM job.company_id)
    OR (g.user_id IS NOT NULL AND g.user_id<>p_user_id AND (g.company_id IS NULL OR g.company_id IS DISTINCT FROM job.company_id)))) THEN
  RAISE EXCEPTION 'Retained gigs use account roles or types' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM public.invoice_reminders WHERE invoice_id=ANY(invoice_ids) AND user_id IS NOT NULL AND user_id<>p_user_id)
 OR EXISTS(SELECT 1 FROM public.sponsor_impressions WHERE invoice_id=ANY(invoice_ids) AND user_id IS NOT NULL AND user_id<>p_user_id) THEN
  RAISE EXCEPTION 'Retained invoice history requires resolution' USING ERRCODE='42501';
 END IF;
 -- Recheck external outcomes at purge time as well as freeze time. Never
 -- discard the only recovery payload for an unresolved provider operation.
 IF EXISTS(SELECT 1 FROM public.account_external_operations o
  WHERE (o.user_id=p_user_id OR o.company_id=job.company_id) AND o.state<>'finished') THEN
  RAISE EXCEPTION 'External operation is unconfirmed' USING ERRCODE='55000';
 END IF;
 IF EXISTS(SELECT 1 FROM public.invoice_mail_dispatches d
  LEFT JOIN public.account_external_operations o ON o.id=d.operation_id
  WHERE (d.user_id=p_user_id OR o.company_id=job.company_id OR d.invoice_id=ANY(invoice_ids))
  AND (o.id IS NULL OR o.user_id<>d.user_id OR o.kind<>'mail'
   OR (o.company_id IS NOT NULL AND o.company_id IS DISTINCT FROM job.company_id)
   OR (d.user_id<>p_user_id AND o.company_id IS DISTINCT FROM job.company_id)
   OR (d.state<>'cancelled' AND (d.state<>'accepted' OR d.reconciled_at IS NULL OR d.archived_at IS NULL))
   OR EXISTS(SELECT 1 FROM public.invoices i WHERE i.id=d.invoice_id AND NOT (i.id=ANY(invoice_ids))))) THEN
  RAISE EXCEPTION 'Mail history requires resolution' USING ERRCODE='55000';
 END IF;
 PERFORM set_config('amida.deletion_lease',p_token::text,true);
 DELETE FROM public.invoice_mail_dispatches d WHERE d.user_id=p_user_id OR d.invoice_id=ANY(invoice_ids)
  OR EXISTS(SELECT 1 FROM public.account_external_operations o WHERE o.id=d.operation_id AND o.company_id=job.company_id);
 DELETE FROM public.account_external_operations WHERE user_id=p_user_id OR company_id=job.company_id;
 DELETE FROM public.receipt_file_retirements WHERE user_id=p_user_id OR company_id=job.company_id;

 DELETE FROM public.invoice_reminders WHERE user_id=p_user_id OR invoice_id=ANY(invoice_ids);
 DELETE FROM public.invoice_creation_requests WHERE user_id=p_user_id OR company_id=job.company_id;
 DELETE FROM public.invoice_gigs WHERE user_id=p_user_id OR company_id=job.company_id OR gig_id=ANY(gig_ids) OR invoice_id=ANY(invoice_ids);
 DELETE FROM public.invoice_lines WHERE user_id=p_user_id OR company_id=job.company_id OR invoice_id=ANY(invoice_ids);
 DELETE FROM public.gig_attachments WHERE user_id=p_user_id OR company_id=job.company_id OR gig_id=ANY(gig_ids);
 DELETE FROM public.gig_dates WHERE user_id=p_user_id OR company_id=job.company_id OR gig_id=ANY(gig_ids);
 FOREACH tbl IN ARRAY ARRAY['expenses','invoices','gigs','contacts','clients','company_documents','gig_types','positions'] LOOP
  EXECUTE format('DELETE FROM public.%I WHERE user_id=$1 OR company_id=$2',tbl) USING p_user_id,job.company_id;
 END LOOP;
 DELETE FROM public.company_invitations WHERE company_id=job.company_id;
 UPDATE public.company_invitations SET used_by=NULL WHERE used_by=p_user_id;
 FOREACH tbl IN ARRAY ARRAY['api_keys','user_categories','user_instruments','user_sessions','activity_events','usage_tracking','organization_members','sponsor_impressions','ai_usage_logs','exchange_rates','subscriptions','company_settings','onboarding_completions','registration_completions'] LOOP
  EXECUTE format('DELETE FROM public.%I WHERE user_id=$1',tbl) USING p_user_id;
 END LOOP;
 UPDATE public.invitation_codes SET created_by=NULL WHERE created_by=p_user_id;
 UPDATE public.invitation_codes SET used_by=NULL WHERE used_by=p_user_id;
 UPDATE public.admin_users SET granted_by=NULL WHERE granted_by=p_user_id;
 DELETE FROM public.company_members WHERE user_id=p_user_id;
 DELETE FROM public.supplier_aliases WHERE company_id=job.company_id;
 DELETE FROM public.companies WHERE id=job.company_id;
 UPDATE public.account_deletion_progress SET purged_at=coalesce(purged_at,clock_timestamp()) WHERE user_id=p_user_id;
 -- Keep progress and the frozen manifest until auth deletion is confirmed.
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.purge_account_deletion_data(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.purge_account_deletion_data(uuid,uuid) TO service_role;
CREATE TABLE public.account_deletion_receipts (
 token_hash text PRIMARY KEY CHECK(token_hash ~ '^[0-9a-f]{64}$'),
 user_id uuid NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT clock_timestamp()+interval '7 days'
);
ALTER TABLE public.account_deletion_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.account_deletion_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX account_deletion_receipts_user ON public.account_deletion_receipts(user_id);
CREATE FUNCTION public.issue_account_deletion_receipt(p_user_id uuid,p_token_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 DELETE FROM public.account_deletion_receipts WHERE user_id=p_user_id AND expires_at<=clock_timestamp();
 INSERT INTO public.account_deletion_receipts(token_hash,user_id) VALUES(p_token_hash,p_user_id);
 RETURN true;
END $$;
CREATE FUNCTION public.check_account_deletion_receipt(p_token_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid; job public.account_deletion_progress%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT user_id INTO uid FROM public.account_deletion_receipts WHERE token_hash=p_token_hash AND expires_at>clock_timestamp();
 IF NOT FOUND THEN RAISE EXCEPTION 'Receipt unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=uid FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('completed',false); END IF;
 -- A receipt cannot initiate deletion or bypass data/storage/billing cleanup.
 -- It may only finalize the journal after transactional purge AND auth absence.
 IF job.step=3 AND job.purged_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid) THEN
  UPDATE public.account_deletion_progress SET step=4,files=NULL,lease_token=NULL,lease_until=NULL,updated_at=clock_timestamp() WHERE user_id=uid;
  RETURN jsonb_build_object('completed',true);
 END IF;
 RETURN jsonb_build_object('completed',job.step=4 AND NOT EXISTS(SELECT 1 FROM auth.users WHERE id=uid));
END $$;
REVOKE ALL ON FUNCTION public.issue_account_deletion_receipt(uuid,text),public.check_account_deletion_receipt(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.issue_account_deletion_receipt(uuid,text),public.check_account_deletion_receipt(text) TO service_role;
COMMIT;
