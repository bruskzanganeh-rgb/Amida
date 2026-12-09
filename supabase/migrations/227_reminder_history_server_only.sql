BEGIN;
-- Reminder history is recorded by record_accepted_reminder after provider acceptance.
-- Older installations also have table-level grants independent of the column grants.
DROP POLICY IF EXISTS "Record accessible invoice reminders" ON public.invoice_reminders;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.invoice_reminders
  FROM PUBLIC, anon, authenticated;
REVOKE INSERT (id, invoice_id, user_id, sent_to, subject, message, reminder_number, sent_at, created_at, provider_message_id),
       UPDATE (id, invoice_id, user_id, sent_to, subject, message, reminder_number, sent_at, created_at, provider_message_id)
  ON public.invoice_reminders FROM PUBLIC, anon, authenticated;
COMMIT;
