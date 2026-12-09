BEGIN;
CREATE OR REPLACE FUNCTION public.get_next_invoice_number(cid uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE next_num integer;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND NOT public.is_company_member(cid) THEN
    RAISE EXCEPTION 'Active company membership required' USING ERRCODE = '42501';
  END IF;
  UPDATE public.companies SET next_invoice_number = next_invoice_number + 1
    WHERE id = cid RETURNING next_invoice_number - 1 INTO next_num;
  IF NOT FOUND THEN RAISE EXCEPTION 'Company not found' USING ERRCODE = 'P0002'; END IF;
  RETURN next_num;
END;
$$;
REVOKE ALL ON FUNCTION public.get_next_invoice_number(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_next_invoice_number(uuid) TO authenticated, service_role;
COMMIT;
