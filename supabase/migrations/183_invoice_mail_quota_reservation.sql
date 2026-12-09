BEGIN;
ALTER TABLE public.invoice_mail_dispatches DROP CONSTRAINT invoice_mail_dispatches_state_check;
ALTER TABLE public.invoice_mail_dispatches ADD CONSTRAINT invoice_mail_dispatches_state_check
 CHECK(state IN ('prepared','sending','accepted','cancelled'));
CREATE INDEX invoice_mail_dispatch_pending_quota ON public.invoice_mail_dispatches(user_id,first_attempt_at)
 WHERE reconciled_at IS NULL AND state IN ('sending','accepted');
DROP FUNCTION public.claim_invoice_mail_dispatch(uuid,uuid);
CREATE FUNCTION public.claim_invoice_mail_dispatch(p_id uuid,p_user_id uuid,p_limit bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.invoice_mail_dispatches%ROWTYPE; moment timestamptz:=clock_timestamp(); used bigint; reserved bigint; month_start timestamptz;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit<0 OR p_limit>9007199254740991 THEN RAISE EXCEPTION 'Invalid email ceiling' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('mail-quota:'||p_user_id::text,183));
 SELECT * INTO job FROM public.invoice_mail_dispatches WHERE id=p_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.invoices i JOIN public.company_members m ON m.company_id=i.company_id
  WHERE i.id=job.invoice_id AND m.user_id=p_user_id AND m.removed_at IS NULL) THEN
  RAISE EXCEPTION 'Dispatch unavailable' USING ERRCODE='42501';
 END IF;
 IF job.state='cancelled' THEN RETURN jsonb_build_object('outcome','quota_exhausted'); END IF;
 IF job.state='accepted' THEN RETURN jsonb_build_object('outcome','accepted','dispatch',to_jsonb(job)); END IF;
 -- Resend retains keys for 24h. Reserve a full hour for latency/clock margins.
 IF job.first_attempt_at IS NOT NULL AND moment>=job.first_attempt_at+interval '23 hours' THEN
  RETURN jsonb_build_object('outcome','needs_review');
 END IF;
 IF job.lease_until>moment THEN RETURN jsonb_build_object('outcome','busy'); END IF;
 IF job.first_attempt_at IS NULL AND p_limit>0 THEN
  month_start:=date_trunc('month',moment AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  -- One statement/snapshot: reconciliation transfers a reservation into usage
  -- atomically, so it must never be counted twice or missed between two reads.
  SELECT coalesce((SELECT email_send_count FROM public.usage_tracking WHERE user_id=p_user_id
    AND year=extract(year FROM month_start AT TIME ZONE 'UTC')::int
    AND month=extract(month FROM month_start AT TIME ZONE 'UTC')::int),0),
   (SELECT count(*) FROM public.invoice_mail_dispatches WHERE user_id=p_user_id
    AND first_attempt_at>=month_start AND first_attempt_at<month_start+interval '1 month'
    AND reconciled_at IS NULL AND state IN ('sending','accepted')) INTO used,reserved;
  IF used+reserved>=p_limit THEN
   UPDATE public.invoice_mail_dispatches SET state='cancelled',payload='{}'::jsonb WHERE id=p_id;
   PERFORM public.finish_account_external_operation(p_user_id,job.operation_id,true);
   RETURN jsonb_build_object('outcome','quota_exhausted');
  END IF;
 END IF;
 UPDATE public.invoice_mail_dispatches SET state='sending',first_attempt_at=coalesce(first_attempt_at,moment),
  lease_until=moment+interval '2 minutes' WHERE id=p_id RETURNING * INTO job;
 RETURN jsonb_build_object('outcome','send','dispatch',to_jsonb(job));
END $$;

REVOKE ALL ON FUNCTION public.claim_invoice_mail_dispatch(uuid,uuid,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_invoice_mail_dispatch(uuid,uuid,bigint) TO service_role;
COMMIT;
