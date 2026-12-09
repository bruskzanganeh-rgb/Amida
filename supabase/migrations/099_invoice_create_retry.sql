BEGIN;
CREATE TABLE public.invoice_creation_requests (
 user_id uuid NOT NULL REFERENCES auth.users(id),
 company_id uuid NOT NULL REFERENCES public.companies(id),
 request_id uuid NOT NULL,
 payload jsonb NOT NULL,
 invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
 completed boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id,company_id,request_id)
);
ALTER TABLE public.invoice_creation_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_active_requests ON public.invoice_creation_requests TO authenticated
 USING(user_id=auth.uid() AND company_id=public.get_user_company_id())
 WITH CHECK(user_id=auth.uid() AND company_id=public.get_user_company_id());
GRANT SELECT,INSERT ON public.invoice_creation_requests TO authenticated;
GRANT UPDATE(invoice_id,completed) ON public.invoice_creation_requests TO authenticated;
-- Retain completed request tombstones when invoices are deleted. No client delete grant.
REVOKE ALL ON public.invoice_creation_requests FROM anon;
DROP FUNCTION public.create_invoice_with_lines(jsonb,jsonb,uuid[]);

-- Invoker rights keep table grants and RLS in force. Any failed line, link or
-- status update rolls the invoice and its allocated number back together.
CREATE OR REPLACE FUNCTION public.create_invoice_with_lines(p_invoice jsonb, p_lines jsonb, p_gig_ids uuid[], p_request_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
 v public.invoices;
 cid uuid := public.get_user_company_id();
 saved_id uuid;
 type_id uuid;
 auto_id uuid;
 gid uuid;
 net numeric;
 tax numeric;
 line_count integer;
 changed integer;
 request public.invoice_creation_requests;
 request_payload jsonb;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN
  RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501';
 END IF;
 IF p_request_id IS NULL THEN RAISE EXCEPTION 'Request key required' USING ERRCODE='22023'; END IF;
 request_payload:=jsonb_build_object('invoice',p_invoice,'lines',p_lines,'gigs',
   (SELECT COALESCE(jsonb_agg(id ORDER BY id),'[]') FROM (SELECT DISTINCT unnest(COALESCE(p_gig_ids,ARRAY[]::uuid[])) AS id) s));
 INSERT INTO public.invoice_creation_requests(user_id,company_id,request_id,payload)
 VALUES(auth.uid(),cid,p_request_id,request_payload) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT request FROM public.invoice_creation_requests
 WHERE user_id=auth.uid() AND company_id=cid AND request_id=p_request_id FOR UPDATE;
 IF request.payload IS DISTINCT FROM request_payload THEN
  RAISE EXCEPTION 'Request key already used for different content' USING ERRCODE='22023';
 END IF;
 IF request.completed THEN
  IF request.invoice_id IS NULL THEN RAISE EXCEPTION 'Previously created invoice was deleted' USING ERRCODE='P0002'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.invoices WHERE id=request.invoice_id AND company_id=cid AND user_id=auth.uid()) THEN
   RAISE EXCEPTION 'Previous invoice unavailable' USING ERRCODE='42501';
  END IF;
  RETURN request.invoice_id;
 END IF;
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' OR jsonb_array_length(p_lines)=0 THEN
  RAISE EXCEPTION 'Invoice lines required' USING ERRCODE='22023';
 END IF;
 v := jsonb_populate_record(NULL::public.invoices,p_invoice);
 IF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=v.client_id AND company_id=cid) THEN
  RAISE EXCEPTION 'Client unavailable' USING ERRCODE='42501';
 END IF;
 IF v.exchange_rate IS NULL OR v.exchange_rate<=0 OR v.exchange_rate::text IN ('NaN','Infinity','-Infinity') THEN
  RAISE EXCEPTION 'Valid conversion rate required' USING ERRCODE='22023';
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(description text,amount numeric,vat_rate numeric)
  WHERE l.description IS NULL OR btrim(l.description)='' OR l.amount IS NULL
   OR l.amount::text IN ('NaN','Infinity','-Infinity') OR l.vat_rate IS NULL
   OR l.vat_rate<0 OR l.vat_rate>100 OR l.vat_rate::text='NaN') THEN
  RAISE EXCEPTION 'Invalid invoice line' USING ERRCODE='22023';
 END IF;
 SELECT round(sum(l.amount),2), CASE WHEN COALESCE(v.reverse_charge,false) THEN 0 ELSE round(sum(l.amount*l.vat_rate/100),2) END
 INTO net,tax FROM jsonb_to_recordset(p_lines) AS l(amount numeric,vat_rate numeric);
 IF v.subtotal IS DISTINCT FROM net OR v.vat_amount IS DISTINCT FROM tax OR v.total IS DISTINCT FROM net+tax THEN
  RAISE EXCEPTION 'Invoice totals do not match lines' USING ERRCODE='22023';
 END IF;
 -- Serializes numbering and standalone type creation within this company.
 v.invoice_number := public.get_next_invoice_number(cid);
 FOREACH gid IN ARRAY COALESCE(p_gig_ids,ARRAY[]::uuid[]) LOOP
  PERFORM 1 FROM public.gigs WHERE id=gid AND company_id=cid AND client_id=v.client_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Gig unavailable or belongs to another client' USING ERRCODE='42501'; END IF;
 END LOOP;
 INSERT INTO public.invoices(client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,total_base,currency,exchange_rate,status,reference_person_override,notes,reverse_charge,customer_vat_number)
 VALUES(v.client_id,v.invoice_number,v.invoice_date,v.due_date,net,v.vat_rate,tax,net+tax,round((net+tax)*v.exchange_rate,2),v.currency,v.exchange_rate,'draft',v.reference_person_override,v.notes,COALESCE(v.reverse_charge,false),v.customer_vat_number)
 RETURNING id INTO saved_id;
 INSERT INTO public.invoice_lines(invoice_id,description,amount,vat_rate,sort_order)
 SELECT saved_id,l.value->>'description',(l.value->>'amount')::numeric,(l.value->>'vat_rate')::numeric,l.ordinality-1
 FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS l(value,ordinality);
 IF cardinality(COALESCE(p_gig_ids,ARRAY[]::uuid[]))>0 THEN
  INSERT INTO public.invoice_gigs(invoice_id,gig_id) SELECT saved_id,id FROM (SELECT DISTINCT unnest(p_gig_ids) AS id) s;
  UPDATE public.gigs SET status='invoiced' WHERE id=ANY(p_gig_ids);
  GET DIAGNOSTICS changed=ROW_COUNT;
  SELECT count(DISTINCT id) INTO line_count FROM unnest(p_gig_ids) AS id;
  IF changed<>line_count THEN RAISE EXCEPTION 'Gig status update denied' USING ERRCODE='42501'; END IF;
 ELSE
  SELECT id INTO type_id FROM public.gig_types WHERE company_id=cid AND (name='Övrigt' OR name_en='Other') ORDER BY id LIMIT 1;
  IF type_id IS NULL THEN
   INSERT INTO public.gig_types(name,name_en,vat_rate) VALUES('Övrigt','Other',0) RETURNING id INTO type_id;
  END IF;
  INSERT INTO public.gigs(client_id,gig_type_id,date,currency,fee,exchange_rate,fee_base,status)
  VALUES(v.client_id,type_id,v.invoice_date,v.currency,net,v.exchange_rate,round(net*v.exchange_rate,2),'invoiced') RETURNING id INTO auto_id;
  INSERT INTO public.invoice_gigs(invoice_id,gig_id) VALUES(saved_id,auto_id);
 END IF;
 UPDATE public.invoice_creation_requests SET invoice_id=saved_id,completed=true
 WHERE user_id=auth.uid() AND company_id=cid AND request_id=p_request_id;
 RETURN saved_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_invoice_with_lines(jsonb,jsonb,uuid[],uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_invoice_with_lines(jsonb,jsonb,uuid[],uuid) TO authenticated;
COMMIT;
