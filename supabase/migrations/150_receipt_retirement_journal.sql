BEGIN;
CREATE TABLE public.receipt_file_retirements (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), expense_id uuid NOT NULL,
 user_id uuid, company_id uuid, old_url text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), removed_at timestamptz
);
ALTER TABLE public.receipt_file_retirements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.receipt_file_retirements FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.journal_replaced_receipt() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF OLD.attachment_url IS NOT NULL AND OLD.attachment_url<>'' AND OLD.attachment_url IS DISTINCT FROM NEW.attachment_url THEN
  INSERT INTO public.receipt_file_retirements(expense_id,user_id,company_id,old_url) VALUES(OLD.id,OLD.user_id,OLD.company_id,OLD.attachment_url);
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.journal_replaced_receipt() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER journal_replaced_receipt AFTER UPDATE OF attachment_url ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.journal_replaced_receipt();
CREATE FUNCTION public.receipt_file_references() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT coalesce(jsonb_agg(value),'[]'::jsonb) INTO result FROM (
  SELECT attachment_url value FROM public.expenses UNION ALL SELECT file_url FROM public.expenses
  UNION ALL SELECT original_pdf_url FROM public.invoices UNION ALL SELECT pdf_url FROM public.invoices
  UNION ALL SELECT file_path FROM public.account_external_operations WHERE file_bucket='expenses' AND state<>'finished'
 ) refs WHERE value IS NOT NULL AND value<>'';
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.receipt_file_references() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.receipt_file_references() TO service_role;
COMMIT;
