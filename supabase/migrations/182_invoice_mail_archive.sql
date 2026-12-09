BEGIN;
ALTER TABLE public.invoice_mail_dispatches ADD COLUMN archived_at timestamptz;
ALTER TABLE public.invoice_mail_dispatches ADD COLUMN archived_path text;
CREATE FUNCTION public.find_invoice_mail_dispatch(p_id uuid,p_user_id uuid,p_invoice_id uuid,p_kind text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.invoices i JOIN public.company_members m ON m.company_id=i.company_id WHERE i.id=p_invoice_id AND m.user_id=p_user_id AND m.removed_at IS NULL) THEN
  RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501';
 END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id;
 IF NOT FOUND THEN RETURN NULL; END IF;
 IF job.user_id<>p_user_id OR job.invoice_id<>p_invoice_id OR job.kind<>p_kind THEN
  RAISE EXCEPTION 'Dispatch mismatch' USING ERRCODE='42501';
 END IF;
 RETURN to_jsonb(job);
END $$;
CREATE FUNCTION public.complete_invoice_mail_archive(p_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE; path text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501'; END IF;
 IF job.archived_at IS NOT NULL THEN RETURN true; END IF;
 IF job.reconciled_at IS NULL THEN RAISE EXCEPTION 'Reconciliation required' USING ERRCODE='22023'; END IF;
 path:='invoices/'||job.invoice_id::text||'/dispatch-'||job.id::text||'.pdf';
 IF NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='expenses' AND name=path) THEN
  RAISE EXCEPTION 'Archive missing' USING ERRCODE='22023';
 END IF;
 PERFORM 1 FROM public.invoices WHERE id=job.invoice_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501'; END IF;
 -- A delayed recovery must never replace a newer archived invoice version.
 IF job.kind='invoice' THEN
  UPDATE public.invoices SET pdf_url=path WHERE id=job.invoice_id AND NOT EXISTS(
   SELECT 1 FROM public.invoice_mail_dispatches newer WHERE newer.invoice_id=job.invoice_id AND newer.kind='invoice'
    AND newer.archived_at IS NOT NULL AND (newer.first_attempt_at,newer.id)>(job.first_attempt_at,job.id));
 ELSE
  UPDATE public.invoices SET pdf_url=path WHERE id=job.invoice_id AND pdf_url IS NULL;
 END IF;
 UPDATE public.invoice_mail_dispatches SET archived_at=clock_timestamp(),archived_path=path WHERE id=p_id;
 PERFORM public.finish_account_external_operation(p_user_id,job.operation_id,true);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.find_invoice_mail_dispatch(uuid,uuid,uuid,text),public.complete_invoice_mail_archive(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.find_invoice_mail_dispatch(uuid,uuid,uuid,text),public.complete_invoice_mail_archive(uuid,uuid) TO service_role;
COMMIT;
