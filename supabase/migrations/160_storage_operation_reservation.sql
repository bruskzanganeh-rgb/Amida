BEGIN;
ALTER TABLE public.account_external_operations ADD COLUMN reserved_bytes bigint NOT NULL DEFAULT 0 CHECK(reserved_bytes>=0);
-- Reservations share the existing durable operation lifecycle. Unknown outcomes
-- remain reserved; only confirmed persistence/removal releases the reservation.
CREATE FUNCTION public.reserve_operation_storage(p_user_id uuid,p_operation_id uuid,p_bytes bigint,p_limit bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE operation public.account_external_operations; used_bytes numeric; pending_bytes numeric;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_bytes IS NULL OR p_bytes<0 OR p_bytes>9007199254740991 OR p_limit IS NULL OR p_limit<0 OR p_limit>9007199254740991 THEN
  RAISE EXCEPTION 'Invalid storage size' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('storage:'||p_user_id::text,160));
 SELECT * INTO operation FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR operation.kind<>'storage' OR operation.state<>'active' THEN
  RAISE EXCEPTION 'Storage operation unavailable' USING ERRCODE='42501';
 END IF;
 IF operation.reserved_bytes>0 THEN
  IF operation.reserved_bytes<>p_bytes THEN RAISE EXCEPTION 'Reservation size changed' USING ERRCODE='22023'; END IF;
  RETURN true;
 END IF;
 used_bytes:=public.storage_usage_bytes(p_user_id);
 SELECT coalesce(sum(reserved_bytes),0) INTO pending_bytes FROM public.account_external_operations
 WHERE user_id=p_user_id AND state<>'finished' AND id<>p_operation_id;
 IF p_limit>0 AND used_bytes+pending_bytes+p_bytes>p_limit THEN RETURN false; END IF;
 UPDATE public.account_external_operations SET reserved_bytes=p_bytes,updated_at=clock_timestamp() WHERE id=p_operation_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.reserve_operation_storage(uuid,uuid,bigint,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_operation_storage(uuid,uuid,bigint,bigint) TO service_role;
COMMIT;
