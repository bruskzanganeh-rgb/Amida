BEGIN;
ALTER TABLE public.receipt_file_retirements ADD COLUMN last_checked_at timestamptz;
CREATE FUNCTION public.pending_receipt_retirements(p_user_id uuid,p_exclude_url text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cid uuid; result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 SELECT company_id INTO cid FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL;
 WITH selected AS (
  SELECT id FROM public.receipt_file_retirements
  WHERE removed_at IS NULL AND (company_id=cid OR (company_id IS NULL AND user_id=p_user_id))
  AND old_url IS DISTINCT FROM p_exclude_url
  AND (last_checked_at IS NULL OR last_checked_at<clock_timestamp()-interval '5 minutes')
  ORDER BY last_checked_at NULLS FIRST,created_at,id LIMIT 5 FOR UPDATE SKIP LOCKED
 ), checked AS (
  UPDATE public.receipt_file_retirements r SET last_checked_at=clock_timestamp() FROM selected s WHERE r.id=s.id RETURNING r.old_url
 ) SELECT coalesce(jsonb_agg(DISTINCT old_url),'[]'::jsonb) INTO result FROM checked;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.pending_receipt_retirements(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pending_receipt_retirements(uuid,text) TO service_role;
COMMIT;
