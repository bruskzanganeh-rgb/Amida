-- Keep public pricing/branding readable without exposing provider credentials.
-- Administrators retain their existing policy; service_role retains server access.
BEGIN;
DROP POLICY IF EXISTS "Anyone can read config" ON public.platform_config;
DROP POLICY IF EXISTS "Public pricing and branding" ON public.platform_config;
CREATE POLICY "Public pricing and branding" ON public.platform_config
FOR SELECT TO anon, authenticated
USING (
  key = 'branding_name'
  OR key ~ '^(free|pro|team)_(invoice_limit|receipt_scan_limit|email_send_limit|storage_mb|price_monthly|price_yearly|features)$'
);
COMMIT;
