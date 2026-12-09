BEGIN;
-- Both helpers are called by auth/setup with the server role, never by browsers.
-- Keep the server workflow while removing direct cross-user RPC access.
REVOKE ALL ON FUNCTION public.claim_orphaned_data(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.use_invitation_code(text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_orphaned_data(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.use_invitation_code(text, uuid) TO service_role;
COMMIT;
