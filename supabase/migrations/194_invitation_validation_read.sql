-- Invitation validation needs these lifecycle fields; tokens remain server-only.
GRANT SELECT (used_by, expires_at) ON public.company_invitations TO service_role;
