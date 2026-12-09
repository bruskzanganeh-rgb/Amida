BEGIN;
CREATE FUNCTION public.authorize_api_gig_file(p_user uuid, p_gig uuid, p_attachment uuid DEFAULT NULL, p_path text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT EXISTS (
   SELECT FROM public.gigs g
   JOIN public.company_members m ON m.company_id = g.company_id
    AND m.user_id = p_user AND m.removed_at IS NULL
   WHERE g.id = p_gig AND g.user_id = p_user
   AND ((p_attachment IS NULL AND p_path IS NULL) OR EXISTS (
     SELECT FROM public.gig_attachments a
     JOIN storage.objects o ON o.bucket_id = 'gig-attachments' AND o.name = a.file_path
     JOIN public.storage_object_companies b ON b.object_id = o.id AND b.company_id = g.company_id
     WHERE a.id = p_attachment AND a.gig_id = g.id AND a.company_id = g.company_id
       AND a.user_id = p_user AND a.file_path = p_path
   ))
 )
$$;
REVOKE ALL ON FUNCTION public.authorize_api_gig_file(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_api_gig_file(uuid,uuid,uuid,text) TO service_role;
COMMIT;
