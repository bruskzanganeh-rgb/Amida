BEGIN;
DROP FUNCTION public.import_invoice_with_client(jsonb,text);
CREATE FUNCTION public.import_invoice_with_client(p_invoice jsonb,p_new_client_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE v public.invoices; cid uuid:=public.get_user_company_id(); client uuid; num integer;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 v:=jsonb_populate_record(NULL::public.invoices,p_invoice);
 IF v.id IS NULL OR v.original_pdf_url IS NULL OR v.original_pdf_url='' THEN
  RAISE EXCEPTION 'Import identity and original file required' USING ERRCODE='22023';
 END IF;
 IF NOT public.has_confirmed_invoice_import_file(cid,v.original_pdf_url) THEN RAISE EXCEPTION 'Verified original upload required' USING ERRCODE='42501'; END IF;
 num:=public.allocate_import_invoice_number(cid,v.invoice_number);
 client:=v.client_id;
 IF client IS NULL THEN
  IF p_new_client_name IS NULL OR btrim(p_new_client_name)='' THEN RAISE EXCEPTION 'Client name required' USING ERRCODE='22023'; END IF;
  INSERT INTO public.clients(name) VALUES(p_new_client_name) RETURNING id INTO client;
 ELSIF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=client AND company_id=cid) THEN
  RAISE EXCEPTION 'Client unavailable' USING ERRCODE='42501';
 END IF;
 INSERT INTO public.invoices(id,invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status,imported_from_pdf,original_pdf_url)
 VALUES(v.id,num,client,v.invoice_date,v.due_date,v.subtotal,v.vat_rate,v.vat_amount,v.total,'paid',true,v.original_pdf_url);
 RETURN jsonb_build_object('id',v.id,'client_id',client);
END $$;
REVOKE ALL ON FUNCTION public.import_invoice_with_client(jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.import_invoice_with_client(jsonb,text) TO authenticated;
COMMIT;
