BEGIN;
CREATE OR REPLACE FUNCTION public.accept_invoice_mail_dispatch(p_id uuid,p_user_id uuid,p_provider_message_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_provider_message_id IS NULL OR length(btrim(p_provider_message_id))=0 OR length(p_provider_message_id)>255 THEN
  RAISE EXCEPTION 'Invalid provider confirmation' USING ERRCODE='22023';
 END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501'; END IF;
 IF job.state NOT IN ('sending','accepted') OR job.first_attempt_at IS NULL THEN RAISE EXCEPTION 'Dispatch was not attempted' USING ERRCODE='22023'; END IF;
 IF job.provider_message_id IS NOT NULL AND job.provider_message_id<>p_provider_message_id THEN
  RAISE EXCEPTION 'Provider confirmation mismatch' USING ERRCODE='22023';
 END IF;
 UPDATE public.invoice_mail_dispatches SET state='accepted',provider_message_id=p_provider_message_id,
  accepted_at=coalesce(accepted_at,clock_timestamp()),lease_until=NULL WHERE id=p_id;
 -- Keep the external operation open until status/history/usage are reconciled.
 RETURN true;
END $$;
ALTER FUNCTION public.claim_invoice_mail_dispatch(uuid,uuid,bigint) SET timezone='UTC';
COMMIT;
