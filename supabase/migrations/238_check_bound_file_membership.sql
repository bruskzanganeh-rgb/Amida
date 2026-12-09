BEGIN;
CREATE OR REPLACE FUNCTION public.current_company_owns_storage_object(p_object uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT FROM public.storage_object_companies b
   JOIN public.company_members m ON m.company_id = b.company_id
   WHERE b.object_id = p_object AND m.user_id = auth.uid() AND m.removed_at IS NULL)
$$;
COMMIT;
