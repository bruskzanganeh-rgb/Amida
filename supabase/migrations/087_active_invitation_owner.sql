BEGIN;
DROP POLICY "Owners can create invitations" ON public.company_invitations;
CREATE POLICY "Owners can create invitations" ON public.company_invitations
FOR INSERT TO authenticated WITH CHECK (
  public.is_active_company_owner(company_id) AND invited_by = auth.uid()
);
DROP POLICY "Owners can delete invitations" ON public.company_invitations;
CREATE POLICY "Owners can delete invitations" ON public.company_invitations
FOR DELETE TO authenticated USING (public.is_active_company_owner(company_id));
COMMIT;
