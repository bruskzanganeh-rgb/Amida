BEGIN;
CREATE FUNCTION public.may_read_api_gig_file(p_user uuid, p_gig uuid, p_attachment uuid, p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT public.authorize_api_gig_file(p_user,p_gig,p_attachment,p_path) OR EXISTS (
   SELECT FROM receipt_continuity.gig_reads r
   JOIN public.company_members m ON m.company_id=r.company AND m.user_id=r.reader AND m.removed_at IS NULL
   JOIN public.gigs g ON g.id=r.gig AND g.company_id=r.company AND g.user_id=r.reader
   JOIN public.gig_attachments a ON a.id=r.attachment AND a.gig_id=g.id
     AND a.company_id=r.company AND a.user_id=r.reader AND a.file_path=r.file_path
   JOIN storage.objects o ON o.id=r.object_id AND o.version=r.object_version
     AND o.bucket_id='gig-attachments' AND o.name=r.object_name
   WHERE r.reader=p_user AND r.gig=p_gig AND r.attachment=p_attachment
     AND r.file_path=p_path AND r.object_name=p_path
 )
$$;
REVOKE ALL ON FUNCTION public.may_read_api_gig_file(uuid,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.may_read_api_gig_file(uuid,uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
