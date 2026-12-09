-- Enable the existing owner-only revoke action. RLS policy
-- "Owners can delete invitations" checks active company ownership.
GRANT DELETE ON public.company_invitations TO authenticated;
-- Metadata required by the pending-invitations list; no invitation tokens.
GRANT SELECT (id, company_id, invited_email, created_at, expires_at, used_by)
ON public.company_invitations TO authenticated;
