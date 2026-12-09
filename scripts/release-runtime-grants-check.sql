-- Run after migration 124 against the isolated release database; read-only assertions.
BEGIN;
DO $$ DECLARE col text; BEGIN
 FOREACH col IN ARRAY ARRAY['date','supplier','amount','currency','amount_base','company_id','category','notes','attachment_url','file_size','gig_id','is_private','user_id'] LOOP
  IF NOT has_column_privilege('authenticated','public.expenses',col,'INSERT') THEN RAISE EXCEPTION 'Missing receipt column %',col; END IF;
 END LOOP;
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.expenses'::regclass) THEN RAISE EXCEPTION 'Expense RLS disabled'; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='expenses' AND with_check LIKE '%get_user_company_id%') THEN RAISE EXCEPTION 'Company insert constraint missing'; END IF;
 IF NOT has_column_privilege('service_role','public.invoices','total_base','SELECT') THEN RAISE EXCEPTION 'Summary currency read missing'; END IF;
END $$;
ROLLBACK;
