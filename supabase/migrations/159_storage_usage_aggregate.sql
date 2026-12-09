BEGIN;
-- Preserve user-scoped accounting, including only receipts with an attachment.
-- Aggregate before returning through PostgREST, regardless of its row limit.
CREATE FUNCTION public.storage_usage_bytes(p_user_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE total_bytes bigint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN
  RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(sum(bytes),0) INTO total_bytes FROM (
  SELECT file_size AS bytes FROM public.gig_attachments WHERE user_id=p_user_id
  UNION ALL
  SELECT file_size FROM public.expenses WHERE user_id=p_user_id AND attachment_url IS NOT NULL
  UNION ALL
  SELECT file_size FROM public.company_documents WHERE user_id=p_user_id
 ) files;
 RETURN total_bytes;
END $$;
REVOKE ALL ON FUNCTION public.storage_usage_bytes(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.storage_usage_bytes(uuid) TO service_role;
COMMIT;
