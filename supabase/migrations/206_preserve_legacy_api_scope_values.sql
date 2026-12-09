-- Preserve scope values already accepted by the deployed database. This does
-- not grant endpoint access: individual API handlers still require their scope.
BEGIN;
ALTER TABLE public.api_keys DROP CONSTRAINT api_keys_scopes_valid;
ALTER TABLE public.api_keys ADD CONSTRAINT api_keys_scopes_valid CHECK (
 scopes <@ ARRAY['read:gigs','write:gigs','read:invoices','write:invoices',
 'read:clients','write:clients','read:expenses','write:expenses',
 'read:gig-types','read:positions']::text[]
);
COMMIT;
