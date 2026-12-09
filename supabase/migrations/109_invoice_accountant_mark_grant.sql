-- Preserve the existing direct and bulk accountant-sent marking.
-- Row-level invoice policies still determine which invoices may be updated.
-- Do not grant broad UPDATE access to identity or ownership columns.
GRANT UPDATE (sent_to_accountant_at) ON public.invoices TO authenticated;
