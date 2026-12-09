-- Explicit privileges required by receipt creation and the owner-scoped v1 summary.
-- No anonymous access, no RLS-policy changes, and no new service write grants.
BEGIN;
GRANT INSERT(date,supplier,amount,currency,amount_base,company_id,category,notes,attachment_url,file_size,gig_id,is_private,user_id) ON public.expenses TO authenticated;
GRANT SELECT (id,name) ON public.clients TO service_role;
GRANT SELECT (id,name) ON public.gig_types TO service_role;
GRANT SELECT (id,date,project_name,venue,fee,fee_base,currency,status,user_id,company_id,client_id,gig_type_id) ON public.gigs TO service_role;
GRANT SELECT (id,invoice_number,total,total_base,currency,due_date,status,user_id,company_id,client_id,invoice_date) ON public.invoices TO service_role;
GRANT SELECT (id,date,supplier,amount,currency,category,user_id,company_id) ON public.expenses TO service_role;
COMMIT;
