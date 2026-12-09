-- Admin routes authorize the caller before managing registration codes on the server.
GRANT SELECT, DELETE ON public.invitation_codes TO service_role;
GRANT INSERT (code, max_uses, expires_at, created_by),
      UPDATE (created_by, used_by)
  ON public.invitation_codes TO service_role;
