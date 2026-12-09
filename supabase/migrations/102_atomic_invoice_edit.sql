BEGIN;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS content_revision bigint NOT NULL DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS totals_overridden boolean NOT NULL DEFAULT false;
CREATE OR REPLACE FUNCTION public.advance_invoice_revision() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$ BEGIN
 NEW.content_revision:=OLD.content_revision+1; RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS advance_invoice_revision ON public.invoices;
CREATE TRIGGER advance_invoice_revision BEFORE UPDATE ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.advance_invoice_revision();
CREATE OR REPLACE FUNCTION public.edit_invoice_with_lines(
 p_id uuid,p_revision bigint,p_invoice jsonb,p_lines jsonb,p_override_totals boolean DEFAULT false
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE
 old_invoice public.invoices;
 v public.invoices;
 cid uuid:=public.get_user_company_id();
 net numeric; tax numeric; item record; line_id uuid; changed integer;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 SELECT * INTO old_invoice FROM public.invoices WHERE id=p_id AND company_id=cid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501'; END IF;
 IF p_revision IS DISTINCT FROM old_invoice.content_revision THEN
  RAISE EXCEPTION 'Invoice changed; reload before saving' USING ERRCODE='40001';
 END IF;
 v:=jsonb_populate_record(old_invoice,p_invoice);
 IF NOT EXISTS(SELECT 1 FROM public.clients WHERE id=v.client_id AND company_id=cid) THEN RAISE EXCEPTION 'Client unavailable' USING ERRCODE='42501'; END IF;
 IF v.invoice_number<=0 OR v.invoice_date IS NULL OR v.due_date IS NULL OR v.status IS NULL OR v.currency IS NULL OR btrim(v.currency)='' OR v.exchange_rate IS NULL OR v.exchange_rate<=0 OR v.exchange_rate::text IN('NaN','Infinity','-Infinity') THEN
  RAISE EXCEPTION 'Invalid invoice fields' USING ERRCODE='22023'; END IF;
 IF jsonb_typeof(p_lines) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Lines required' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(description text,amount numeric,vat_rate numeric)
 WHERE l.description IS NULL OR btrim(l.description)='' OR l.amount IS NULL OR l.amount::text IN('NaN','Infinity','-Infinity') OR l.vat_rate IS NULL OR l.vat_rate<0 OR l.vat_rate>100 OR l.vat_rate::text='NaN') THEN
  RAISE EXCEPTION 'Invalid line' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(id uuid) WHERE l.id IS NOT NULL GROUP BY l.id HAVING count(*)>1) THEN RAISE EXCEPTION 'Duplicate line ID' USING ERRCODE='22023'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(id uuid) WHERE l.id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.invoice_lines WHERE id=l.id AND invoice_id=p_id)) THEN
  RAISE EXCEPTION 'Line belongs to another invoice' USING ERRCODE='42501'; END IF;
 SELECT COALESCE(round(sum(amount),2),0),CASE WHEN COALESCE(v.reverse_charge,false) THEN 0 ELSE COALESCE(round(sum(CASE WHEN COALESCE(is_vat_exempt,false) THEN 0 ELSE amount*vat_rate/100 END),2),0) END INTO net,tax
 FROM jsonb_to_recordset(p_lines) AS l(amount numeric,vat_rate numeric,is_vat_exempt boolean);
 -- Explicit correction mode preserves imported/manual total corrections. Never infer it.
 IF NOT COALESCE(p_override_totals,false) THEN
  IF jsonb_array_length(p_lines)=0 OR v.subtotal IS DISTINCT FROM net OR v.vat_amount IS DISTINCT FROM tax OR v.total IS DISTINCT FROM net+tax THEN
   RAISE EXCEPTION 'Totals do not match lines' USING ERRCODE='22023'; END IF;
 ELSE
  IF v.subtotal IS NULL OR v.vat_amount IS NULL OR v.total IS NULL OR v.subtotal::text IN('NaN','Infinity','-Infinity') OR v.vat_amount::text IN('NaN','Infinity','-Infinity') OR v.total::text IN('NaN','Infinity','-Infinity') OR v.total<>round(v.subtotal+v.vat_amount,2) THEN
   RAISE EXCEPTION 'Invalid corrected totals' USING ERRCODE='22023'; END IF;
 END IF;
 DELETE FROM public.invoice_lines existing WHERE invoice_id=p_id AND NOT EXISTS(SELECT 1 FROM jsonb_to_recordset(p_lines) AS l(id uuid) WHERE l.id=existing.id);
 FOR item IN SELECT value,ordinality FROM jsonb_array_elements(p_lines) WITH ORDINALITY LOOP
  line_id:=(item.value->>'id')::uuid;
  IF line_id IS NULL THEN
   INSERT INTO public.invoice_lines(invoice_id,description,amount,vat_rate,is_vat_exempt,sort_order)
   VALUES(p_id,item.value->>'description',(item.value->>'amount')::numeric,(item.value->>'vat_rate')::numeric,COALESCE((item.value->>'is_vat_exempt')::boolean,false),item.ordinality-1);
  ELSE
   UPDATE public.invoice_lines SET description=item.value->>'description',amount=(item.value->>'amount')::numeric,vat_rate=(item.value->>'vat_rate')::numeric,is_vat_exempt=COALESCE((item.value->>'is_vat_exempt')::boolean,false),sort_order=item.ordinality-1 WHERE id=line_id AND invoice_id=p_id;
   GET DIAGNOSTICS changed=ROW_COUNT;
   IF changed<>1 THEN RAISE EXCEPTION 'Line not updated' USING ERRCODE='42501'; END IF;
  END IF;
 END LOOP;
 UPDATE public.invoices SET invoice_number=v.invoice_number,client_id=v.client_id,invoice_date=v.invoice_date,due_date=v.due_date,paid_date=v.paid_date,status=v.status,
 subtotal=v.subtotal,vat_rate=v.vat_rate,vat_amount=v.vat_amount,total=v.total,currency=v.currency,exchange_rate=v.exchange_rate,total_base=round(v.total*v.exchange_rate,2),
 notes=v.notes,reference_person_override=v.reference_person_override,reverse_charge=v.reverse_charge,customer_vat_number=v.customer_vat_number,totals_overridden=COALESCE(p_override_totals,false)
 WHERE id=p_id AND company_id=cid RETURNING * INTO v;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not updated' USING ERRCODE='42501'; END IF;
 RETURN to_jsonb(v);
END $$;
REVOKE ALL ON FUNCTION public.edit_invoice_with_lines(uuid,bigint,jsonb,jsonb,boolean) FROM PUBLIC,anon;
GRANT UPDATE(invoice_number,client_id,invoice_date,due_date,paid_date,status,subtotal,vat_rate,vat_amount,total,currency,exchange_rate,total_base,notes,reference_person_override,reverse_charge,customer_vat_number,totals_overridden) ON public.invoices TO authenticated;
GRANT UPDATE(description,amount,vat_rate,is_vat_exempt,sort_order) ON public.invoice_lines TO authenticated;
GRANT EXECUTE ON FUNCTION public.edit_invoice_with_lines(uuid,bigint,jsonb,jsonb,boolean) TO authenticated;
COMMIT;
