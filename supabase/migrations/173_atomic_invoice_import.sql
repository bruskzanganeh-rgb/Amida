BEGIN;
-- Use the same company-row lock as normal invoice allocation. Explicit reviewed
-- numbers are retained; future automatic numbers must not collide with them.
CREATE FUNCTION public.allocate_import_invoice_number(p_company_id uuid,p_requested integer)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE n integer; current_next integer;
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_company_member(p_company_id) THEN
  RAISE EXCEPTION 'Active company membership required' USING ERRCODE='42501';
 END IF;
 SELECT next_invoice_number INTO current_next FROM public.companies WHERE id=p_company_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Company unavailable' USING ERRCODE='42501'; END IF;
 IF p_requested>0 THEN n:=p_requested;
 ELSE SELECT greatest(coalesce(max(invoice_number),0)+1,current_next) INTO n FROM public.invoices WHERE company_id=p_company_id; END IF;
 IF EXISTS(SELECT 1 FROM public.invoices WHERE company_id=p_company_id AND invoice_number=n) THEN
  RAISE EXCEPTION 'Invoice number already exists' USING ERRCODE='23505';
 END IF;
 UPDATE public.companies SET next_invoice_number=greatest(current_next,n+1) WHERE id=p_company_id;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.allocate_import_invoice_number(uuid,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.allocate_import_invoice_number(uuid,integer) TO authenticated;
-- Existing reviewed "create client" choice; retain company RLS/defaults.
GRANT INSERT(name) ON public.clients TO authenticated;
CREATE FUNCTION public.import_invoice_with_client(p_invoice jsonb,p_new_client_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE v public.invoices; cid uuid:=public.get_user_company_id(); client uuid; num integer;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 v:=jsonb_populate_record(NULL::public.invoices,p_invoice);
 IF v.id IS NULL OR v.original_pdf_url IS NULL OR v.original_pdf_url='' THEN
  RAISE EXCEPTION 'Import identity and original file required' USING ERRCODE='22023';
 END IF;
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
 RETURN v.id;
END $$;
REVOKE ALL ON FUNCTION public.import_invoice_with_client(jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.import_invoice_with_client(jsonb,text) TO authenticated;
COMMIT;
