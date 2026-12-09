BEGIN;
CREATE INDEX account_deletion_receipts_expiry ON public.account_deletion_receipts(expires_at);
-- Reuse the database scheduler already installed by migration 082. This job
-- removes capabilities only; deletion progress/recovery payloads are untouched.
SELECT cron.schedule(
 'expire-account-deletion-receipts',
 '17 * * * *',
 $job$DELETE FROM public.account_deletion_receipts WHERE token_hash IN (
  SELECT token_hash FROM public.account_deletion_receipts
  WHERE expires_at<=clock_timestamp() ORDER BY expires_at LIMIT 10000
 )$job$
);
COMMIT;
