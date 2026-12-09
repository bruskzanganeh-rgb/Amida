BEGIN;
-- Default grants vary by database. Checkout only needs ordinary row operations.
REVOKE ALL PRIVILEGES ON TABLE public.subscription_purchase_attempts FROM service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.subscription_purchase_attempts TO service_role;
COMMIT;
