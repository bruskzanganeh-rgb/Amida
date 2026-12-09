BEGIN;
-- Billing writes must be verified by server routes, Stripe/Apple hooks, or admin RPCs.
-- Keep existing user/company SELECT policies so account information remains readable.
DROP POLICY IF EXISTS "Owner manages subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "System creates subscription" ON public.subscriptions;
DROP POLICY IF EXISTS "Users own their subscription" ON public.subscriptions;
COMMIT;
