BEGIN;
-- A confirmed upload has no remaining file transfer. Give document persistence
-- fifteen minutes before cancellation becomes eligible. This is a deadline,
-- not an inference that a worker stopped. The reference fence rejects late saves;
-- existing references still prevent deletion. Unconfirmed uploads never expire here.
CREATE OR REPLACE FUNCTION public.pending_abandoned_document_cleanup(p_user_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
  SELECT op.id FROM public.account_external_operations op
  WHERE op.user_id=p_user_id AND op.kind='storage' AND (op.state='uncertain' OR (op.state='active' AND op.upload_confirmed_at<clock_timestamp()-interval '15 minutes'))
  AND op.file_bucket='company-documents' AND op.file_path IS NOT NULL AND op.upload_confirmed_at IS NOT NULL
  AND (op.cleanup_attempted_at IS NULL OR op.cleanup_attempted_at<clock_timestamp()-interval '5 minutes')
  AND EXISTS(SELECT 1 FROM public.company_members cm WHERE cm.user_id=p_user_id AND cm.company_id=op.company_id AND cm.removed_at IS NULL)
  ORDER BY op.created_at LIMIT 5 FOR UPDATE OF op SKIP LOCKED
 ), claimed AS (
  UPDATE public.account_external_operations op SET cleanup_attempted_at=clock_timestamp(),state='uncertain'
  FROM candidates c WHERE op.id=c.id RETURNING op.id
 ) SELECT coalesce(jsonb_agg(id),'[]'::jsonb) INTO result FROM claimed;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.pending_abandoned_document_cleanup(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.pending_abandoned_document_cleanup(uuid) TO service_role;
COMMIT;
