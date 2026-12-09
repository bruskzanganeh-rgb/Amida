BEGIN;
-- Recover user uploads only where membership at upload time is unambiguous.
WITH history AS (
  SELECT o.id, array_agg(DISTINCT m.company_id) AS companies
  FROM storage.objects o JOIN public.company_members m ON m.user_id::text = o.owner_id
  WHERE o.bucket_id IN ('expenses','gig-attachments','company-documents')
    AND m.joined_at <= o.created_at AND (m.removed_at IS NULL OR m.removed_at > o.created_at)
  GROUP BY o.id
)
INSERT INTO public.storage_object_companies(object_id,company_id)
SELECT id,companies[1] FROM history WHERE cardinality(companies)=1
ON CONFLICT (object_id) DO NOTHING;

CREATE FUNCTION public.current_company_owns_storage_object(p_object uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (SELECT FROM public.storage_object_companies b
   WHERE b.object_id = p_object AND b.company_id = public.get_user_company_id())
$$;
REVOKE ALL ON FUNCTION public.current_company_owns_storage_object(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_company_owns_storage_object(uuid) TO authenticated;

-- Existing document, expense and gig rules still determine row visibility.
CREATE POLICY require_bound_file_read ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id NOT IN ('expenses','gig-attachments','company-documents') OR public.current_company_owns_storage_object(id));
CREATE POLICY require_bound_file_update ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated
 USING (bucket_id NOT IN ('expenses','gig-attachments','company-documents') OR public.current_company_owns_storage_object(id));
CREATE POLICY require_bound_file_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
 USING (bucket_id NOT IN ('expenses','gig-attachments','company-documents') OR public.current_company_owns_storage_object(id));
COMMIT;
