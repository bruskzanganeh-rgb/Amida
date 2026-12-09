BEGIN;
-- Private, immutable provider payloads. Application routes are connected in a
-- subsequent step; no browser can read recipient addresses or attachment bytes.
CREATE TABLE public.invoice_mail_dispatches (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 invoice_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('invoice','reminder')),
 input_hash text NOT NULL CHECK (input_hash ~ '^[0-9a-f]{64}$'),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
 operation_id uuid NOT NULL,
 state text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared','sending','accepted')),
 first_attempt_at timestamptz,
 lease_until timestamptz,
 provider_message_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 accepted_at timestamptz,
 CHECK ((state='accepted') = (provider_message_id IS NOT NULL))
);
ALTER TABLE public.invoice_mail_dispatches ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.invoice_mail_dispatches FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX invoice_mail_dispatch_invoice ON public.invoice_mail_dispatches(invoice_id,user_id);

CREATE FUNCTION public.prepare_invoice_mail_dispatch(
 p_id uuid,p_user_id uuid,p_invoice_id uuid,p_kind text,p_input_hash text,p_payload jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE; operation uuid; cid uuid;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_id IS NULL OR p_user_id IS NULL OR p_invoice_id IS NULL OR p_kind IS NULL OR p_kind NOT IN ('invoice','reminder')
 OR p_input_hash IS NULL OR p_input_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Invalid dispatch identity' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mail:'||p_id::text,180));
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id;
 IF FOUND THEN
  IF job.user_id<>p_user_id OR job.invoice_id<>p_invoice_id OR job.kind<>p_kind OR job.input_hash<>p_input_hash THEN
   RAISE EXCEPTION 'Dispatch identity mismatch' USING ERRCODE='22023';
  END IF;
 ELSE
  IF p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' OR octet_length(p_payload::text)>60000000 THEN
   RAISE EXCEPTION 'Invalid dispatch payload' USING ERRCODE='22023';
  END IF;
  -- This reserves an external operation and checks account-deletion fences.
  operation:=public.begin_account_external_operation(p_user_id,'mail');
  SELECT company_id INTO cid FROM public.invoices WHERE id=p_invoice_id;
  IF cid IS NULL OR NOT EXISTS(SELECT 1 FROM public.company_members WHERE company_id=cid AND user_id=p_user_id AND removed_at IS NULL) THEN
   RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501';
  END IF;
  INSERT INTO public.invoice_mail_dispatches(id,user_id,invoice_id,kind,input_hash,payload,operation_id)
   VALUES(p_id,p_user_id,p_invoice_id,p_kind,p_input_hash,p_payload,operation) RETURNING * INTO job;
 END IF;
 -- Re-check membership on replay; knowing an old id is not authorization.
 IF NOT EXISTS(SELECT 1 FROM public.invoices i JOIN public.company_members m ON m.company_id=i.company_id
  WHERE i.id=p_invoice_id AND m.user_id=p_user_id AND m.removed_at IS NULL) THEN
  RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501';
 END IF;
 RETURN to_jsonb(job);
END $$;

CREATE FUNCTION public.claim_invoice_mail_dispatch(p_id uuid,p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE; moment timestamptz:=clock_timestamp();
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.invoices i JOIN public.company_members m ON m.company_id=i.company_id
  WHERE i.id=job.invoice_id AND m.user_id=p_user_id AND m.removed_at IS NULL) THEN
  RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501';
 END IF;
 IF job.state='accepted' THEN RETURN jsonb_build_object('outcome','accepted','dispatch',to_jsonb(job)); END IF;
 -- Resend retains keys for 24h. Reserve a full hour for latency/clock margins.
 IF job.first_attempt_at IS NOT NULL AND moment>=job.first_attempt_at+interval '23 hours' THEN
  RETURN jsonb_build_object('outcome','needs_review');
 END IF;
 IF job.lease_until>moment THEN RETURN jsonb_build_object('outcome','busy'); END IF;
 UPDATE public.invoice_mail_dispatches SET state='sending',first_attempt_at=coalesce(first_attempt_at,moment),
  lease_until=moment+interval '2 minutes' WHERE id=p_id RETURNING * INTO job;
 RETURN jsonb_build_object('outcome','send','dispatch',to_jsonb(job));
END $$;

CREATE FUNCTION public.accept_invoice_mail_dispatch(p_id uuid,p_user_id uuid,p_provider_message_id text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_provider_message_id IS NULL OR length(btrim(p_provider_message_id))=0 OR length(p_provider_message_id)>255 THEN
  RAISE EXCEPTION 'Invalid provider confirmation' USING ERRCODE='22023';
 END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501'; END IF;
 IF job.state='prepared' THEN RAISE EXCEPTION 'Dispatch was not attempted' USING ERRCODE='22023'; END IF;
 IF job.provider_message_id IS NOT NULL AND job.provider_message_id<>p_provider_message_id THEN
  RAISE EXCEPTION 'Provider confirmation mismatch' USING ERRCODE='22023';
 END IF;
 UPDATE public.invoice_mail_dispatches SET state='accepted',provider_message_id=p_provider_message_id,
  accepted_at=coalesce(accepted_at,clock_timestamp()),lease_until=NULL WHERE id=p_id;
 -- Keep the external operation open until status/history/usage are reconciled.
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.prepare_invoice_mail_dispatch(uuid,uuid,uuid,text,text,jsonb),
 public.claim_invoice_mail_dispatch(uuid,uuid),public.accept_invoice_mail_dispatch(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.prepare_invoice_mail_dispatch(uuid,uuid,uuid,text,text,jsonb),
 public.claim_invoice_mail_dispatch(uuid,uuid),public.accept_invoice_mail_dispatch(uuid,uuid,text) TO service_role;
COMMIT;
