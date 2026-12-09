BEGIN;
CREATE FUNCTION public.guard_invoice_identity_update()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF current_user IN ('anon','authenticated') AND (
 NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
 OR NEW.company_id IS DISTINCT FROM OLD.company_id) THEN
  RAISE EXCEPTION 'Invoice identity requires a trusted server operation' USING ERRCODE='42501';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_invoice_identity_update BEFORE UPDATE ON public.invoices
FOR EACH ROW EXECUTE FUNCTION public.guard_invoice_identity_update();
COMMIT;
