BEGIN;
CREATE OR REPLACE FUNCTION public.mark_invoice_paid(p_invoice_id uuid, p_paid_date date)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE
 cid uuid:=public.get_user_company_id();
 original public.invoices;
 changed integer;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 IF p_paid_date IS NULL THEN RAISE EXCEPTION 'Payment date required' USING ERRCODE='22023'; END IF;
 SELECT * INTO original FROM public.invoices WHERE id=p_invoice_id AND company_id=cid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501'; END IF;
 -- Existing AFTER UPDATE trigger sync_gig_status_from_invoice handles all
 -- junction and legacy links in this same transaction. Do not duplicate its
 -- writes using caller gig visibility: company invoice access may legitimately
 -- include another member's personal gig.
 -- A replay must not replace the date recorded by the first successful call.
 IF original.status IS DISTINCT FROM 'paid' OR original.paid_date IS NULL THEN
  UPDATE public.invoices SET status='paid',paid_date=p_paid_date WHERE id=p_invoice_id AND company_id=cid;
  GET DIAGNOSTICS changed=ROW_COUNT;
  IF changed<>1 THEN RAISE EXCEPTION 'Invoice payment not updated' USING ERRCODE='42501'; END IF;
 END IF;
 RETURN p_invoice_id;
END $$;
REVOKE ALL ON FUNCTION public.mark_invoice_paid(uuid,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.mark_invoice_paid(uuid,date) TO authenticated;
COMMIT;
