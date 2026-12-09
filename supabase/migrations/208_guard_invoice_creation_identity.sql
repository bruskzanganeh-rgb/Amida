BEGIN;
CREATE FUNCTION public.guard_invoice_creation_identity()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user IN ('anon','authenticated') AND (
 auth.uid() IS NULL OR NEW.user_id IS DISTINCT FROM auth.uid()
 OR NEW.company_id IS NULL
 OR NEW.company_id IS DISTINCT FROM public.get_user_company_id()) THEN
  RAISE EXCEPTION 'Invoice creation requires the active user and company' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_invoice_creation_identity BEFORE INSERT ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_creation_identity();
COMMIT;
