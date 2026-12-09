BEGIN;
ALTER TABLE public.invoice_mail_dispatches ADD COLUMN reconciled_at timestamptz;
ALTER TABLE public.invoice_mail_dispatches ADD COLUMN reconciliation_result jsonb;

CREATE FUNCTION public.reconcile_invoice_mail_dispatch(p_id uuid,p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE; inv public.invoices%ROWTYPE;
 reminder jsonb; result jsonb; usage_time timestamp; recipient text; subject_text text; message_text text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO inv FROM public.invoices WHERE id=job.invoice_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.company_members WHERE company_id=inv.company_id AND user_id=p_user_id AND removed_at IS NULL) THEN
  RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501';
 END IF;
 IF job.state<>'accepted' THEN RAISE EXCEPTION 'Provider acceptance required' USING ERRCODE='22023'; END IF;
 IF job.reconciled_at IS NOT NULL THEN RETURN job.reconciliation_result; END IF;
 recipient:=job.payload->'to'->>0; subject_text:=job.payload->>'subject'; message_text:=job.payload->>'text';
 IF recipient IS NULL OR length(btrim(recipient))=0 OR subject_text IS NULL THEN
  RAISE EXCEPTION 'Dispatch payload incomplete' USING ERRCODE='22023';
 END IF;
 IF job.kind='reminder' THEN
  reminder:=public.record_accepted_reminder(p_user_id,job.invoice_id,job.provider_message_id,recipient,subject_text,nullif(message_text,''));
 ELSE
  UPDATE public.invoices SET status=CASE WHEN status='draft' THEN 'sent'::public.invoice_status ELSE status END,
   sent_date=coalesce(sent_date,job.first_attempt_at) WHERE id=job.invoice_id;
 END IF;
 -- Attribute recovery to the original attempt month, not the recovery month.
 usage_time:=timezone('UTC',job.first_attempt_at);
 INSERT INTO public.usage_tracking(user_id,year,month,email_send_count)
  VALUES(p_user_id,extract(year FROM usage_time)::int,extract(month FROM usage_time)::int,1)
 ON CONFLICT(user_id,year,month) DO UPDATE SET email_send_count=coalesce(public.usage_tracking.email_send_count,0)+1;
 INSERT INTO public.activity_events(user_id,event_type,entity_type,entity_id,metadata)
  VALUES(p_user_id,CASE WHEN job.kind='reminder' THEN 'invoice_reminder_sent' ELSE 'invoice_sent' END,
   'invoice',job.invoice_id::text,jsonb_build_object('to',recipient,'invoice_number',inv.invoice_number,
    'dispatch_id',job.id,'reminder_number',reminder->'reminder_number'));
 result:=jsonb_build_object('success',true,'reminderNumber',reminder->'reminder_number');
 UPDATE public.invoice_mail_dispatches SET reconciled_at=clock_timestamp(),reconciliation_result=result WHERE id=p_id;
 -- PDF archival still has to be confirmed before finishing the external operation.
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_invoice_mail_dispatch(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_invoice_mail_dispatch(uuid,uuid) TO service_role;
COMMIT;
