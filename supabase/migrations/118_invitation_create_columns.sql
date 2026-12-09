-- Existing active-owner RLS validates company and invited_by; invitation tokens stay server-only.
GRANT INSERT(company_id,invited_by,invited_email) ON public.company_invitations TO authenticated;
GRANT SELECT(id,company_id,invited_by,token) ON public.company_invitations TO service_role;
