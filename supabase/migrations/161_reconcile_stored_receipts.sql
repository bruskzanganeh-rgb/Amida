BEGIN;
-- A saved expense plus the actual storage object proves persistence even when
-- the process stopped before finishing its journal. Age alone is never proof.
CREATE FUNCTION public.reconcile_stored_receipt_operations(p_user_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE reconciled integer;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 WITH candidates AS (
  SELECT op.id FROM public.account_external_operations op
  WHERE op.user_id=p_user_id AND op.kind='storage' AND op.state IN ('active','uncertain')
  AND op.file_bucket='expenses' AND op.reserved_bytes>0
  AND EXISTS(SELECT 1 FROM public.company_members cm WHERE cm.user_id=p_user_id AND cm.company_id=op.company_id AND cm.removed_at IS NULL)
  AND EXISTS(SELECT 1 FROM public.expenses e WHERE e.user_id=p_user_id AND e.company_id=op.company_id
   AND public.receipt_reference_key(e.attachment_url)=op.file_path AND e.file_size=op.reserved_bytes)
  AND EXISTS(SELECT 1 FROM storage.objects obj WHERE obj.bucket_id='expenses' AND obj.name=op.file_path
   AND CASE WHEN obj.metadata->>'size' ~ '^[0-9]+$' THEN (obj.metadata->>'size')::numeric=op.reserved_bytes ELSE false END)
  ORDER BY op.created_at LIMIT 20 FOR UPDATE OF op SKIP LOCKED
 )
 UPDATE public.account_external_operations op SET state='finished',updated_at=clock_timestamp()
 FROM candidates c WHERE op.id=c.id;
 GET DIAGNOSTICS reconciled=ROW_COUNT;
 RETURN reconciled;
END $$;
REVOKE ALL ON FUNCTION public.reconcile_stored_receipt_operations(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_stored_receipt_operations(uuid) TO service_role;
CREATE OR REPLACE FUNCTION public.storage_usage_bytes(p_user_id uuid)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE total_bytes bigint;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN
  RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501';
 END IF;
 PERFORM public.reconcile_stored_receipt_operations(p_user_id);
 SELECT coalesce(sum(bytes),0) INTO total_bytes FROM (
  SELECT file_size AS bytes FROM public.gig_attachments WHERE user_id=p_user_id
  UNION ALL
  SELECT file_size FROM public.expenses WHERE user_id=p_user_id AND attachment_url IS NOT NULL
  UNION ALL
  SELECT file_size FROM public.company_documents WHERE user_id=p_user_id
 ) files;
 RETURN total_bytes;
END $$;
COMMIT;
