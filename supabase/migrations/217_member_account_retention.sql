BEGIN;
-- Keep the existing personal-account cleanup, including its retry and billing
-- fences. Detach the member's retained history under the same locks before it
-- inventories personal files. No team record becomes another musician's work.
ALTER FUNCTION public.freeze_account_deletion(uuid,uuid) RENAME TO freeze_personal_account_deletion;
REVOKE ALL ON FUNCTION public.freeze_personal_account_deletion(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

ALTER TABLE public.account_deletion_progress ADD COLUMN retained_team_id uuid;
ALTER TABLE public.invoice_reminders ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE public.expenses ADD COLUMN reimbursement_payer_name text;
GRANT SELECT(reimbursement_payer_name) ON public.expenses TO authenticated,service_role;

CREATE FUNCTION public.protect_reimbursement_payer_name() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user IN ('anon','authenticated') AND NEW.reimbursement_payer_name IS DISTINCT FROM
    (CASE WHEN TG_OP='UPDATE' THEN OLD.reimbursement_payer_name END)
 THEN RAISE EXCEPTION 'Archived reimbursement payer is read only'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_reimbursement_payer_name BEFORE INSERT OR UPDATE OF reimbursement_payer_name
 ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.protect_reimbursement_payer_name();

CREATE FUNCTION public.freeze_account_deletion(p_user_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 job public.account_deletion_progress%ROWTYPE;
 cid uuid;
 payer_name text;
 private_gigs uuid[];
 lock_key text;
 tbl text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required'; END IF;
 SELECT company_id INTO cid FROM public.company_members WHERE user_id=p_user_id AND role='member' LIMIT 1;
 IF cid IS NULL THEN RETURN public.freeze_personal_account_deletion(p_user_id,p_token); END IF;

 FOR lock_key IN SELECT value FROM unnest(ARRAY['company:'||cid::text,'user:'||p_user_id::text]) value ORDER BY value LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(lock_key,138));
 END LOOP;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp()
 OR job.step<>0 THEN RAISE EXCEPTION 'Invalid member deletion lease'; END IF;
 IF job.frozen_at IS NOT NULL THEN
  IF job.retained_team_id IS DISTINCT FROM cid OR job.company_id IS NOT NULL THEN RAISE EXCEPTION 'Member scope changed'; END IF;
  RETURN jsonb_build_object('frozen',true);
 END IF;
 IF NOT EXISTS(SELECT FROM public.company_members WHERE user_id=p_user_id AND company_id=cid AND role='member')
 OR EXISTS(SELECT FROM public.company_members WHERE user_id=p_user_id AND company_id<>cid)
 OR NOT EXISTS(SELECT FROM public.company_members WHERE company_id=cid AND role='owner' AND removed_at IS NULL)
 THEN RAISE EXCEPTION 'Company history requires review'; END IF;
 IF EXISTS(SELECT FROM public.account_external_operations WHERE (user_id=p_user_id OR company_id=cid) AND state<>'finished')
 THEN RAISE EXCEPTION 'Pending external operation'; END IF;
 IF EXISTS(SELECT FROM public.expenses WHERE user_id=p_user_id AND company_id=cid AND is_private) THEN
  SELECT NULLIF(btrim(full_name),'') INTO payer_name FROM public.company_members
   WHERE user_id=p_user_id AND company_id=cid FOR UPDATE;
  IF payer_name IS NULL THEN RAISE EXCEPTION 'Reimbursement payer name required'; END IF;
  UPDATE public.expenses SET reimbursement_payer_name=payer_name
   WHERE user_id=p_user_id AND company_id=cid AND is_private;
 END IF;
 IF EXISTS(SELECT FROM public.invoice_mail_dispatches d LEFT JOIN public.account_external_operations o ON o.id=d.operation_id
  WHERE d.user_id=p_user_id AND (o.id IS NULL OR o.user_id<>p_user_id OR o.company_id IS DISTINCT FROM cid OR
  (d.state<>'cancelled' AND (d.state<>'accepted' OR d.reconciled_at IS NULL OR d.archived_at IS NULL))))
 THEN RAISE EXCEPTION 'Mail history needs reconciliation'; END IF;

 SELECT ARRAY(SELECT g.id FROM public.gigs g JOIN public.companies c ON c.id=g.company_id
  WHERE g.user_id=p_user_id AND g.company_id=cid AND c.gig_visibility='personal') INTO private_gigs;
 -- A shared invoice or expense survives even when its private calendar event goes.
 UPDATE public.invoices SET gig_id=NULL WHERE company_id=cid AND gig_id=ANY(private_gigs);
 UPDATE public.expenses SET gig_id=NULL WHERE company_id=cid AND gig_id=ANY(private_gigs);
 DELETE FROM public.invoice_gigs WHERE company_id=cid AND gig_id=ANY(private_gigs);
 UPDATE public.gigs SET company_id=NULL WHERE id=ANY(private_gigs);
 UPDATE public.gig_dates SET company_id=NULL WHERE company_id=cid AND gig_id=ANY(private_gigs) AND user_id=p_user_id;
 UPDATE public.gig_attachments SET company_id=NULL WHERE company_id=cid AND gig_id=ANY(private_gigs) AND user_id=p_user_id;

 INSERT INTO public.invoice_legacy_archives(invoice_id,file_path,company_id)
 SELECT d.invoice_id,d.archived_path,cid FROM public.invoice_mail_dispatches d JOIN public.invoices i ON i.id=d.invoice_id
 WHERE d.user_id=p_user_id AND i.company_id=cid AND d.archived_path IS NOT NULL ON CONFLICT DO NOTHING;
 UPDATE public.invoice_reminders r SET user_id=NULL FROM public.invoices i
 WHERE r.invoice_id=i.id AND i.company_id=cid AND r.user_id=p_user_id;
 FOREACH tbl IN ARRAY ARRAY['gigs','gig_dates','gig_attachments','invoices','invoice_lines','invoice_gigs','expenses',
  'clients','contacts','positions','gig_types','company_documents','invoice_legacy_archives'] LOOP
  EXECUTE format('UPDATE public.%I SET user_id=NULL WHERE company_id=$1 AND user_id=$2',tbl) USING cid,p_user_id;
 END LOOP;
 -- These are the departing member's own terminal cleanup/billing journals.
 UPDATE public.account_external_operations SET company_id=NULL WHERE user_id=p_user_id AND company_id=cid;
 UPDATE public.receipt_file_retirements SET company_id=NULL WHERE user_id=p_user_id AND company_id=cid;
 UPDATE public.subscriptions SET company_id=NULL WHERE user_id=p_user_id AND company_id=cid;
 UPDATE public.account_deletion_progress SET frozen_at=clock_timestamp(),company_id=NULL,retained_team_id=cid WHERE user_id=p_user_id;
 RETURN jsonb_build_object('frozen',true);
END $$;
REVOKE ALL ON FUNCTION public.freeze_account_deletion(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_account_deletion(uuid,uuid) TO service_role;
-- Preserve membership until personal data removal commits. A failed operation
-- can still return to settings and resume; the company itself is never purged.
ALTER FUNCTION public.purge_account_deletion_data(uuid,uuid) RENAME TO purge_personal_account_deletion_data;
REVOKE ALL ON FUNCTION public.purge_personal_account_deletion_data(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.purge_account_deletion_data(p_user_id uuid,p_token uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required'; END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF job.retained_team_id IS NOT NULL THEN
  IF p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp()
  OR job.step<>3 OR job.frozen_at IS NULL OR job.company_id IS NOT NULL THEN RAISE EXCEPTION 'Invalid member cleanup lease'; END IF;
  PERFORM set_config('amida.deletion_lease',p_token::text,true);
  DELETE FROM public.company_members WHERE company_id=job.retained_team_id AND user_id=p_user_id AND role='member';
 END IF;
 RETURN public.purge_personal_account_deletion_data(p_user_id,p_token);
END $$;
REVOKE ALL ON FUNCTION public.purge_account_deletion_data(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.purge_account_deletion_data(uuid,uuid) TO service_role;
COMMIT;
