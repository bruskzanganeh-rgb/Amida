BEGIN;
CREATE FUNCTION public.admin_invoice_mail_dispatch(p_actor uuid,p_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT public.is_admin(p_actor) THEN RAISE EXCEPTION 'Admin server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='22023'; END IF;
 RETURN to_jsonb(job);
END $$;
CREATE FUNCTION public.admin_confirm_invoice_mail(p_actor uuid,p_id uuid,p_provider_id text,p_input_hash text,p_evidence_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' OR NOT public.is_admin(p_actor) THEN RAISE EXCEPTION 'Admin server access required' USING ERRCODE='42501'; END IF;
 IF p_evidence_hash IS NULL OR p_evidence_hash !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'Evidence hash required' USING ERRCODE='22023'; END IF;
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR job.input_hash IS DISTINCT FROM p_input_hash OR job.first_attempt_at IS NULL OR job.state NOT IN ('sending','accepted') THEN RAISE EXCEPTION 'Attempted dispatch required' USING ERRCODE='22023'; END IF;
 IF NOT (job.payload->'tags' @> jsonb_build_array(jsonb_build_object('name','amida_dispatch','value',p_id::text))) THEN RAISE EXCEPTION 'Legacy dispatch requires separate evidence' USING ERRCODE='22023'; END IF;
 IF job.state='accepted' THEN
  IF job.provider_message_id IS DISTINCT FROM p_provider_id THEN RAISE EXCEPTION 'Provider mismatch' USING ERRCODE='22023'; END IF;
  RETURN true;
 END IF;
 PERFORM public.accept_invoice_mail_dispatch(p_id,job.user_id,p_provider_id);
 INSERT INTO public.audit_logs(table_name,record_id,action,old_data,new_data,changed_fields,user_id)
 VALUES('invoice_mail_dispatches',p_id::text,'UPDATE',jsonb_build_object('state',job.state),
  jsonb_build_object('state','accepted','provider_message_id',p_provider_id,'evidence_sha256',p_evidence_hash,'method','provider_get_verified'),ARRAY['state','provider_message_id'],p_actor);
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.admin_invoice_mail_dispatch(uuid,uuid),public.admin_confirm_invoice_mail(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.admin_invoice_mail_dispatch(uuid,uuid),public.admin_confirm_invoice_mail(uuid,uuid,text,text,text) TO service_role;
COMMIT;
