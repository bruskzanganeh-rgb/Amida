-- Shared exchange rates are trusted financial inputs, not user-editable records.
-- Keep legacy rows intact but clients use only the new server-written source marker.
DROP POLICY IF EXISTS "Users own exchange_rates" ON public.exchange_rates;
REVOKE INSERT, UPDATE, DELETE ON public.exchange_rates FROM anon, authenticated;
GRANT SELECT ON public.exchange_rates TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.exchange_rates TO service_role;
