-- Explicit browser write privileges for existing team controls.
-- Row-level policies and guard_membership_update remain authoritative:
-- no grant to alter member identity, role or company is introduced.
GRANT UPDATE (full_name, removed_at) ON public.company_members TO authenticated;
GRANT UPDATE (gig_visibility) ON public.companies TO authenticated;
