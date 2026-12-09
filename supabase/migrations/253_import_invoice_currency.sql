BEGIN;
-- Imported invoices keep the currency read from the PDF and the rate to the
-- company's base currency (resolved by the import route), so totals in the
-- base currency are correct for foreign-currency invoices too. Without a rate
-- the previous behaviour applies: SEK gets 1, other currencies stay unconverted.
CREATE OR REPLACE FUNCTION public.import_invoice_with_client(p_invoice jsonb,p_new_client_name text,p_gig_ids uuid[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE v public.invoices; cid uuid:=public.get_user_company_id(); client uuid; num integer;
 st public.invoice_status; cur text; rate numeric;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 v:=jsonb_populate_record(NULL::public.invoices,p_invoice);
 IF v.id IS NULL OR v.original_pdf_url IS NULL OR v.original_pdf_url='' THEN
  RAISE EXCEPTION 'Import identity and original file required' USING ERRCODE='22023';
 END IF;
 IF NOT public.has_confirmed_invoice_import_file(cid,v.original_pdf_url) THEN RAISE EXCEPTION 'Verified original upload required' USING ERRCODE='42501'; END IF;
 cur := COALESCE(NULLIF(upper(btrim(v.currency)),''),'SEK');
 IF cur !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'Invalid currency' USING ERRCODE='22023'; END IF;
 rate := v.exchange_rate;
 IF rate IS NOT NULL AND (rate<=0 OR rate::text IN ('NaN','Infinity','-Infinity')) THEN
  RAISE EXCEPTION 'Valid conversion rate required' USING ERRCODE='22023';
 END IF;
 IF rate IS NULL AND cur='SEK' THEN rate := 1; END IF;
 num:=public.allocate_import_invoice_number(cid,v.invoice_number);
 client:=v.client_id;
 IF client IS NULL THEN
  IF p_new_client_name IS NULL OR btrim(p_new_client_name)='' THEN RAISE EXCEPTION 'Client name required' USING ERRCODE='22023'; END IF;
  INSERT INTO public.clients(name) VALUES(p_new_client_name) RETURNING id INTO client;
 ELSIF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=client AND company_id=cid) THEN
  RAISE EXCEPTION 'Client unavailable' USING ERRCODE='42501';
 END IF;
 st := CASE WHEN v.status='sent' THEN 'sent'::public.invoice_status ELSE 'paid'::public.invoice_status END;
 INSERT INTO public.invoices(id,invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,
  currency,exchange_rate,total_base,status,sent_date,paid_date,imported_from_pdf,original_pdf_url,import_fingerprint)
 VALUES(v.id,num,client,v.invoice_date,v.due_date,v.subtotal,v.vat_rate,v.vat_amount,v.total,
  cur,rate,CASE WHEN rate IS NULL THEN NULL ELSE round(v.total*rate,2) END,st,
  COALESCE(v.sent_date,v.invoice_date::timestamptz),
  CASE WHEN st='paid' THEN v.paid_date ELSE NULL END,
  true,v.original_pdf_url,v.import_fingerprint);
 IF cardinality(COALESCE(p_gig_ids,ARRAY[]::uuid[]))>0 THEN
  PERFORM public.link_invoice_gigs(v.id,p_gig_ids);
 END IF;
 RETURN jsonb_build_object('id',v.id,'client_id',client);
END $$;
REVOKE ALL ON FUNCTION public.import_invoice_with_client(jsonb,text,uuid[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.import_invoice_with_client(jsonb,text,uuid[]) TO authenticated;
COMMIT;
