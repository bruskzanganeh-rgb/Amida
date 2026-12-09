-- Preserve display-name editing and owner removal of members; prevent client-side
-- identity/company/role changes. Service-side invitation/onboarding remains available.
BEGIN;
CREATE OR REPLACE FUNCTION public.is_active_company_owner(cid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.company_members
    WHERE company_id = cid AND user_id = auth.uid()
      AND role = 'owner' AND removed_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public.is_active_company_owner(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_company_owner(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.guard_membership_update()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user IN ('postgres', 'service_role') THEN RETURN NEW; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.role IS DISTINCT FROM OLD.role
     OR NEW.joined_at IS DISTINCT FROM OLD.joined_at THEN
    RAISE EXCEPTION 'Membership identity and role require a trusted server operation' USING ERRCODE = '42501';
  END IF;
  IF NEW.removed_at IS DISTINCT FROM OLD.removed_at AND
     (OLD.role = 'owner' OR NOT public.is_active_company_owner(OLD.company_id)) THEN
    RAISE EXCEPTION 'Only an active owner may remove or restore a member' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_membership_update BEFORE UPDATE ON public.company_members
FOR EACH ROW EXECUTE FUNCTION public.guard_membership_update();
DROP POLICY "Members can update own or owners can update any" ON public.company_members;
CREATE POLICY "Active members edit name; owners manage members" ON public.company_members
FOR UPDATE TO authenticated
USING ((user_id = auth.uid() AND removed_at IS NULL) OR public.is_active_company_owner(company_id))
WITH CHECK ((user_id = auth.uid() AND removed_at IS NULL) OR public.is_active_company_owner(company_id));
COMMIT;
