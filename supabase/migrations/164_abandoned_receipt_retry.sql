BEGIN;
ALTER TABLE public.account_external_operations ADD COLUMN cleanup_attempted_at timestamptz;
CREATE FUNCTION public.pending_abandoned_receipt_cleanup(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
  SELECT op.id FROM public.account_external_operations op
  WHERE op.user_id=p_user_id AND op.kind='storage' AND op.state='uncertain'
  AND op.file_bucket='expenses' AND op.file_path IS NOT NULL AND op.upload_confirmed_at IS NOT NULL
  AND (op.cleanup_attempted_at IS NULL OR op.cleanup_attempted_at<clock_timestamp()-interval '5 minutes')
  AND EXISTS(SELECT 1 FROM public.company_members cm WHERE cm.user_id=p_user_id AND cm.company_id=op.company_id AND cm.removed_at IS NULL)
  ORDER BY op.created_at LIMIT 5 FOR UPDATE OF op SKIP LOCKED
 ), claimed AS (
  UPDATE public.account_external_operations op SET cleanup_attempted_at=clock_timestamp()
  FROM candidates c WHERE op.id=c.id RETURNING op.id
 ) SELECT coalesce(jsonb_agg(id),'[]'::jsonb) INTO result FROM claimed;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.pending_abandoned_receipt_cleanup(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pending_abandoned_receipt_cleanup(uuid) TO service_role;
COMMIT;
