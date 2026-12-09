BEGIN;
CREATE FUNCTION public.has_confirmed_invoice_import_file(p_company_id uuid,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT public.is_company_member(p_company_id) THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM public.account_external_operations op
  JOIN storage.objects obj ON obj.bucket_id=op.file_bucket AND obj.name=op.file_path
  WHERE op.user_id=auth.uid() AND op.company_id=p_company_id AND op.kind='storage'
  AND op.state IN ('active','uncertain') AND op.file_bucket='expenses'
  AND op.file_path=public.receipt_reference_key(p_url) AND op.upload_confirmed_at IS NOT NULL
  AND CASE WHEN obj.metadata->>'size' ~ '^[0-9]+$' THEN (obj.metadata->>'size')::numeric=op.reserved_bytes ELSE false END);
END $$;
REVOKE ALL ON FUNCTION public.has_confirmed_invoice_import_file(uuid,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.has_confirmed_invoice_import_file(uuid,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.import_invoice_with_client(p_invoice jsonb,p_new_client_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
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
 RETURN v.id;
END $$;
REVOKE ALL ON FUNCTION public.import_invoice_with_client(jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.import_invoice_with_client(jsonb,text) TO authenticated;
COMMIT;
