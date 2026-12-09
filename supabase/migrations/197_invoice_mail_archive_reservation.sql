BEGIN;
ALTER TABLE public.invoice_mail_dispatches ADD COLUMN cancellation_reason text;
CREATE FUNCTION public.claim_invoice_mail_with_archive(p_id uuid,p_user_id uuid,p_limit bigint,p_storage_limit bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE; op public.account_external_operations%ROWTYPE;
 bytes bigint; used numeric; pending numeric;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_storage_limit IS NULL OR p_storage_limit<0 OR p_storage_limit>9007199254740991 OR p_limit IS NULL OR p_limit<0 OR p_limit>9007199254740991 THEN
  RAISE EXCEPTION 'Invalid ceiling' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('storage:'||p_user_id::text,160));
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.invoices i JOIN public.company_members m ON m.company_id=i.company_id
  WHERE i.id=job.invoice_id AND m.user_id=p_user_id AND m.removed_at IS NULL) THEN
  RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501'; END IF;
 IF job.cancellation_reason='storage' THEN RETURN jsonb_build_object('outcome','storage_quota_exhausted'); END IF;
 IF job.state='cancelled' OR job.archived_at IS NOT NULL THEN
  RETURN public.claim_invoice_mail_dispatch(p_id,p_user_id,p_limit);
 END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=job.operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR op.kind<>'mail' OR op.state='finished' THEN RAISE EXCEPTION 'Mail operation unavailable' USING ERRCODE='42501'; END IF;
 IF job.payload#>>'{attachments,0,contentType}' IS DISTINCT FROM 'application/pdf' THEN RAISE EXCEPTION 'PDF required' USING ERRCODE='22023'; END IF;
 bytes:=octet_length(decode(job.payload#>>'{attachments,0,content}','base64'));
 IF bytes IS NULL OR bytes<=0 THEN RAISE EXCEPTION 'Empty PDF' USING ERRCODE='22023'; END IF;
 IF op.reserved_bytes=0 THEN
  used:=public.storage_usage_bytes(p_user_id);
  SELECT coalesce(sum(reserved_bytes),0) INTO pending FROM public.account_external_operations WHERE user_id=p_user_id AND state<>'finished' AND id<>op.id;
  -- Previously attempted legacy mail must remain recoverable, even over quota.
  IF job.first_attempt_at IS NULL AND p_storage_limit>0 AND used+pending+bytes>p_storage_limit THEN
   UPDATE public.invoice_mail_dispatches SET state='cancelled',cancellation_reason='storage',payload='{}'::jsonb WHERE id=p_id;
   PERFORM public.finish_account_external_operation(p_user_id,op.id,true);
   RETURN jsonb_build_object('outcome','storage_quota_exhausted');
  END IF;
  UPDATE public.account_external_operations SET reserved_bytes=bytes,updated_at=clock_timestamp() WHERE id=op.id;
 ELSIF op.reserved_bytes<>bytes THEN RAISE EXCEPTION 'Archive size changed' USING ERRCODE='22023'; END IF;
 RETURN public.claim_invoice_mail_dispatch(p_id,p_user_id,p_limit);
END $$;
REVOKE ALL ON FUNCTION public.claim_invoice_mail_with_archive(uuid,uuid,bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_invoice_mail_with_archive(uuid,uuid,bigint,bigint) TO service_role;
-- Internal-only legacy claim: no service client can bypass archive reservation.
REVOKE EXECUTE ON FUNCTION public.claim_invoice_mail_dispatch(uuid,uuid,bigint) FROM service_role;
ALTER FUNCTION public.complete_invoice_mail_archive(uuid,uuid) RENAME TO complete_invoice_mail_archive_internal;
REVOKE ALL ON FUNCTION public.complete_invoice_mail_archive_internal(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.complete_invoice_mail_archive(p_id uuid,p_user_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 -- Transfer reservation to stored usage under the same lock as upload admission.
 PERFORM pg_advisory_xact_lock(hashtextextended('storage:'||p_user_id::text,160));
 RETURN public.complete_invoice_mail_archive_internal(p_id,p_user_id);
END $$;
REVOKE ALL ON FUNCTION public.complete_invoice_mail_archive(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_invoice_mail_archive(uuid,uuid) TO service_role;
COMMIT;
