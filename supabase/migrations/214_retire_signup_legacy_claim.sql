-- Older app versions may still call this helper immediately after signup.
-- Registration is complete before that call and does not need this privilege.
REVOKE EXECUTE ON FUNCTION public.claim_orphaned_data(uuid)
  FROM PUBLIC, anon, authenticated, service_role;
