BEGIN;
ALTER TABLE public.business_owner_offers
  ADD COLUMN setup_intent_id text UNIQUE,
  ADD COLUMN payment_customer_id text,
  ADD COLUMN payment_method_id text,
  ADD COLUMN payment_confirmed_at timestamptz;
GRANT SELECT(payment_confirmed_at) ON public.business_owner_offers TO authenticated;
COMMIT;
