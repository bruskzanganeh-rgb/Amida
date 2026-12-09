BEGIN;
CREATE OR REPLACE FUNCTION public.is_company_member(cid uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.company_members
    WHERE company_id = cid AND user_id = auth.uid() AND removed_at IS NULL);
$$;
DROP POLICY "Owners can update their company" ON public.companies;
CREATE POLICY "Owners can update their company" ON public.companies
FOR UPDATE TO authenticated USING (public.is_active_company_owner(id))
WITH CHECK (public.is_active_company_owner(id));
DROP POLICY "Owners can insert members" ON public.company_members;
CREATE POLICY "Owners can insert members" ON public.company_members
FOR INSERT TO authenticated WITH CHECK (public.is_active_company_owner(company_id));
DROP POLICY "Owners can delete members" ON public.company_members;
CREATE POLICY "Owners can delete members" ON public.company_members
FOR DELETE TO authenticated USING (public.is_active_company_owner(company_id) AND role <> 'owner');
COMMIT;
