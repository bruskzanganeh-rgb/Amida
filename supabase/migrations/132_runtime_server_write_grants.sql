-- Server-only operations observed in the actual API/helpers. Do not copy all
-- columns from manual bootstrap grants: identities and unused legacy writes
-- are intentionally excluded.
BEGIN;
GRANT UPDATE(last_used_at) ON public.api_keys TO service_role;
-- API v1 receipt creation; currency recomputation after company currency edits.
GRANT INSERT(date,supplier,amount,currency,amount_base,category,notes,gig_id,user_id,company_id)
 ON public.expenses TO service_role;
GRANT UPDATE(amount_base) ON public.expenses TO service_role;
GRANT UPDATE(exchange_rate,fee_base,travel_expense_base) ON public.gigs TO service_role;
GRANT UPDATE(exchange_rate,total_base) ON public.invoices TO service_role;
-- Verified Stripe/Apple/admin subscription state. No client billing writes.
GRANT UPDATE(plan,status,stripe_customer_id,stripe_subscription_id,stripe_price_id,
 current_period_start,current_period_end,cancel_at_period_end,pending_plan,
 stripe_event_created,admin_override,payment_provider,apple_product_id,
 apple_transaction_id,company_id,updated_at) ON public.subscriptions TO service_role;
-- Existing admin account creation. Atomic member setup runs as a guarded
-- SECURITY DEFINER RPC and needs no direct full_name/phone/onboarding grant.
GRANT INSERT(user_id,company_name,org_number,address,email,phone,bank_account,
 base_currency,onboarding_completed) ON public.company_settings TO service_role;
COMMIT;
