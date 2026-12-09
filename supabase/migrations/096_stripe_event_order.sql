BEGIN;
ALTER TABLE public.subscriptions ADD COLUMN stripe_event_created bigint NOT NULL DEFAULT 0;
COMMIT;
