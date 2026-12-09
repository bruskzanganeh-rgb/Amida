-- The signup server checks the code before creating the account.
GRANT SELECT (id, code, max_uses, use_count, expires_at)
  ON TABLE public.invitation_codes TO service_role;
