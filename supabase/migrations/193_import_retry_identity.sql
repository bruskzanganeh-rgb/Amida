BEGIN;
ALTER TABLE public.company_documents ADD COLUMN import_fingerprint text;
ALTER TABLE public.expenses ADD COLUMN import_fingerprint text;
ALTER TABLE public.invoices ADD COLUMN import_fingerprint text;
GRANT INSERT(id,import_fingerprint) ON public.company_documents TO authenticated;
GRANT INSERT(import_fingerprint) ON public.expenses TO authenticated;
GRANT INSERT(import_fingerprint) ON public.invoices TO authenticated;
CREATE TABLE public.import_item_identities (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
 item_type text NOT NULL,
 fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$')
);
ALTER TABLE public.import_item_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_item_identities FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.claim_import_item_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
BEGIN
 IF NEW.import_fingerprint IS NULL THEN RETURN NEW; END IF;
 IF NEW.user_id IS NULL OR NEW.company_id IS NULL THEN RAISE EXCEPTION 'Import owner required'; END IF;
 -- A primary-key claim spans all three kinds and survives item deletion.
 -- It commits atomically with the item, so failed inserts do not consume it.
 INSERT INTO public.import_item_identities(id,user_id,company_id,item_type,fingerprint)
 VALUES(NEW.id,NEW.user_id,NEW.company_id,TG_TABLE_NAME,NEW.import_fingerprint);
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.claim_import_item_identity() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER claim_import_identity BEFORE INSERT ON public.company_documents FOR EACH ROW EXECUTE FUNCTION public.claim_import_item_identity();
CREATE TRIGGER claim_import_identity BEFORE INSERT ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.claim_import_item_identity();
CREATE TRIGGER claim_import_identity BEFORE INSERT ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.claim_import_item_identity();
-- No UPDATE grant: an import fingerprint cannot be changed by normal clients.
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
 INSERT INTO public.invoices(id,invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status,imported_from_pdf,original_pdf_url,import_fingerprint)
 VALUES(v.id,num,client,v.invoice_date,v.due_date,v.subtotal,v.vat_rate,v.vat_amount,v.total,'paid',true,v.original_pdf_url,v.import_fingerprint);
 RETURN jsonb_build_object('id',v.id,'client_id',client);
END $$;
REVOKE ALL ON FUNCTION public.import_invoice_with_client(jsonb,text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.import_invoice_with_client(jsonb,text) TO authenticated;
COMMIT;
