-- Restore the existing app's writes on schema-only installs. Do not grant
-- UPDATE of company/user identities or client-side billing configuration.
BEGIN;
DO $$ DECLARE relation_name text; BEGIN
 FOREACH relation_name IN ARRAY ARRAY['company_settings','expenses','gig_dates','gig_types','gigs','invoice_gigs','invoice_lines','invoices'] LOOP
  IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname=relation_name AND c.relrowsecurity) THEN
   RAISE EXCEPTION 'Runtime write grant requires RLS on public.%',relation_name;
  END IF;
 END LOOP;
END $$;
-- UI preferences and validated receipt edit fields.
GRANT UPDATE(show_only_my_data) ON public.company_settings TO authenticated;
GRANT UPDATE(amount,amount_base,category,currency,date,gig_id,is_private,notes,sent_to_accountant_at,supplier) ON public.expenses TO authenticated;
-- Invoker-rights save_gig_with_dates/create_invoice_with_lines also rely on
-- these insert grants. Existing company/parent policies apply to every row.
GRANT INSERT ON public.gigs, public.gig_dates, public.gig_types,
 public.invoices, public.invoice_lines, public.invoice_gigs TO authenticated;
GRANT UPDATE(client_id,currency,date,end_date,exchange_rate,fee,fee_base,
 gig_type_id,invoice_notes,notes,position_id,project_name,response_deadline,
 start_date,status,total_days,travel_expense,travel_expense_base,updated_at,venue)
 ON public.gigs TO authenticated;
COMMIT;
