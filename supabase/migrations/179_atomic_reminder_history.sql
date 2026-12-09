BEGIN;
ALTER TABLE public.invoice_reminders ADD COLUMN provider_message_id text;
CREATE UNIQUE INDEX invoice_reminders_provider_message_unique
  ON public.invoice_reminders(provider_message_id) WHERE provider_message_id IS NOT NULL;

CREATE FUNCTION public.record_accepted_reminder(
  p_user_id uuid, p_invoice_id uuid, p_provider_message_id text,
  p_sent_to text, p_subject text, p_message text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE existing public.invoice_reminders%ROWTYPE; cid uuid; next_number integer; saved uuid;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
  END IF;
  IF p_provider_message_id IS NULL OR length(btrim(p_provider_message_id))=0
    OR length(p_provider_message_id)>255 OR p_sent_to IS NULL OR length(btrim(p_sent_to))=0
    OR p_subject IS NULL THEN
    RAISE EXCEPTION 'Invalid reminder confirmation' USING ERRCODE='22023';
  END IF;
  -- Serialize allocation across every sender of this shared invoice.
  SELECT company_id INTO cid FROM public.invoices WHERE id=p_invoice_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.company_members
    WHERE company_id=cid AND user_id=p_user_id AND removed_at IS NULL
  ) THEN RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501'; END IF;

  SELECT * INTO existing FROM public.invoice_reminders WHERE provider_message_id=p_provider_message_id;
  IF FOUND THEN
    IF existing.invoice_id IS DISTINCT FROM p_invoice_id OR existing.user_id IS DISTINCT FROM p_user_id
      OR existing.sent_to IS DISTINCT FROM p_sent_to OR existing.subject IS DISTINCT FROM p_subject
      OR existing.message IS DISTINCT FROM p_message THEN
      RAISE EXCEPTION 'Reminder confirmation mismatch' USING ERRCODE='22023';
    END IF;
    RETURN jsonb_build_object('id',existing.id,'reminder_number',existing.reminder_number,'replayed',true);
  END IF;

  SELECT coalesce(max(reminder_number),0)+1 INTO next_number
    FROM public.invoice_reminders WHERE invoice_id=p_invoice_id;
  INSERT INTO public.invoice_reminders(invoice_id,user_id,sent_to,subject,message,reminder_number,provider_message_id)
    VALUES(p_invoice_id,p_user_id,p_sent_to,p_subject,p_message,next_number,p_provider_message_id)
    RETURNING id INTO saved;
  RETURN jsonb_build_object('id',saved,'reminder_number',next_number,'replayed',false);
END $$;
REVOKE ALL ON FUNCTION public.record_accepted_reminder(uuid,uuid,text,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.record_accepted_reminder(uuid,uuid,text,text,text,text) TO service_role;
-- All application writes now use the authenticated server route and atomic RPC.
REVOKE INSERT(invoice_id,user_id,sent_to,subject,message,reminder_number) ON public.invoice_reminders FROM authenticated;
COMMIT;
