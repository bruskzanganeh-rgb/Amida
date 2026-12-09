-- Existing reviewed import fields; retain row-level company/user checks.
-- No broader table write permission or policy change.
GRANT INSERT(subtotal,vat_rate,vat_amount) ON public.expenses TO authenticated;
