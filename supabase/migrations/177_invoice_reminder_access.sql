-- Reminder history belongs to its invoice, including shared Business invoices.
-- Keep insertion attributed to the caller and require invoice visibility.
BEGIN;
DROP POLICY IF EXISTS "Users own invoice_reminders" ON public.invoice_reminders;
CREATE POLICY "Read accessible invoice reminders" ON public.invoice_reminders
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id));
CREATE POLICY "Record accessible invoice reminders" ON public.invoice_reminders
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND EXISTS (
    SELECT 1 FROM public.invoices i WHERE i.id = invoice_id
  ));
GRANT SELECT ON public.invoice_reminders TO authenticated;
GRANT INSERT(invoice_id,user_id,sent_to,subject,message,reminder_number)
  ON public.invoice_reminders TO authenticated;
COMMIT;
