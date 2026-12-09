BEGIN;
-- Invoices sent outside Amida (e.g. through a Peppol operator) are imported as
-- PDFs. They must be linkable to the gigs they bill so those gigs leave
-- "To invoice", and they may be imported as sent (unpaid) rather than paid.

-- Links gigs to an existing invoice and moves them to the invoice's state.
-- The status trigger on invoices only fires on status changes, so linking
-- must set gig status itself. Invoker rights keep RLS and grants in force.
CREATE OR REPLACE FUNCTION public.link_invoice_gigs(p_invoice_id uuid, p_gig_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
 cid uuid := public.get_user_company_id();
 inv_client uuid;
 inv_status public.invoice_status;
 gid uuid;
 wanted integer;
 changed integer;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN
  RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501';
 END IF;
 SELECT client_id, status INTO inv_client, inv_status FROM public.invoices
 WHERE id=p_invoice_id AND company_id=cid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501'; END IF;
 SELECT count(DISTINCT id) INTO wanted FROM unnest(COALESCE(p_gig_ids,ARRAY[]::uuid[])) AS id;
 IF wanted=0 THEN RETURN 0; END IF;
 FOREACH gid IN ARRAY p_gig_ids LOOP
  PERFORM 1 FROM public.gigs WHERE id=gid AND company_id=cid AND client_id=inv_client FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gig unavailable or belongs to another client' USING ERRCODE='42501'; END IF;
  IF EXISTS(SELECT 1 FROM public.invoice_gigs WHERE gig_id=gid AND invoice_id<>p_invoice_id)
     OR EXISTS(SELECT 1 FROM public.invoices WHERE gig_id=gid AND id<>p_invoice_id) THEN
   RAISE EXCEPTION 'Gig is already on another invoice' USING ERRCODE='23505';
  END IF;
 END LOOP;
 INSERT INTO public.invoice_gigs(invoice_id,gig_id)
 SELECT p_invoice_id, id FROM (SELECT DISTINCT unnest(p_gig_ids) AS id) s
 ON CONFLICT (invoice_id,gig_id) DO NOTHING;
 UPDATE public.gigs
 SET status = CASE WHEN inv_status='paid' THEN 'paid'::public.gig_status ELSE 'invoiced'::public.gig_status END
 WHERE id=ANY(p_gig_ids) AND company_id=cid;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>wanted THEN RAISE EXCEPTION 'Gig status update denied' USING ERRCODE='42501'; END IF;
 RETURN wanted;
END $$;
REVOKE ALL ON FUNCTION public.link_invoice_gigs(uuid,uuid[]) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.link_invoice_gigs(uuid,uuid[]) TO authenticated;

-- Import now takes the status chosen in review ('sent' or 'paid'; anything
-- else keeps the previous 'paid' behaviour) and optional gigs to link, all in
-- one transaction. Imported invoice numbers continue the app's own series.
DROP FUNCTION public.import_invoice_with_client(jsonb,text);
CREATE FUNCTION public.import_invoice_with_client(p_invoice jsonb,p_new_client_name text,p_gig_ids uuid[] DEFAULT NULL)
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
 num:=public.allocate_import_invoice_number(cid,v.invoice_number);
 client:=v.client_id;
 IF client IS NULL THEN
  IF p_new_client_name IS NULL OR btrim(p_new_client_name)='' THEN RAISE EXCEPTION 'Client name required' USING ERRCODE='22023'; END IF;
  INSERT INTO public.clients(name) VALUES(p_new_client_name) RETURNING id INTO client;
 ELSIF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=client AND company_id=cid) THEN
  RAISE EXCEPTION 'Client unavailable' USING ERRCODE='42501';
 END IF;
 st := CASE WHEN v.status='sent' THEN 'sent'::public.invoice_status ELSE 'paid'::public.invoice_status END;
 -- Only SEK has a known base rate here; other currencies keep the old nulls.
 cur := COALESCE(NULLIF(upper(btrim(v.currency)),''),'SEK');
 rate := CASE WHEN cur='SEK' THEN 1 ELSE NULL END;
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
