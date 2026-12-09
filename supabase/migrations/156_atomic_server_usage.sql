BEGIN;
GRANT SELECT(user_id,year,month,invoice_count,receipt_scan_count,email_send_count) ON public.usage_tracking TO service_role;
-- Only trusted server code may register usage. A zero ceiling records an
-- already completed external action; a positive ceiling atomically reserves use.
CREATE FUNCTION public.increment_server_usage(p_user_id uuid,p_type text,p_limit bigint DEFAULT 0)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE field_name text; changed uuid; utc_now timestamp:=timezone('UTC',now());
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit<0 OR p_limit>9007199254740991 THEN RAISE EXCEPTION 'Invalid limit' USING ERRCODE='22023'; END IF;
 field_name:=CASE p_type WHEN 'invoice' THEN 'invoice_count' WHEN 'receipt_scan' THEN 'receipt_scan_count' WHEN 'email_send' THEN 'email_send_count' END;
 IF field_name IS NULL THEN RAISE EXCEPTION 'Invalid usage type' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_user_id) THEN RAISE EXCEPTION 'Account unavailable' USING ERRCODE='42501'; END IF;
 EXECUTE format('INSERT INTO public.usage_tracking(user_id,year,month,%1$I) VALUES($1,$2,$3,1) ON CONFLICT(user_id,year,month) DO UPDATE SET %1$I=coalesce(public.usage_tracking.%1$I,0)+1 WHERE $4=0 OR coalesce(public.usage_tracking.%1$I,0)<$4 RETURNING id',field_name)
 INTO changed USING p_user_id,extract(year FROM utc_now)::int,extract(month FROM utc_now)::int,p_limit;
 RETURN changed IS NOT NULL;
END $$;
REVOKE ALL ON FUNCTION public.increment_server_usage(uuid,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.increment_server_usage(uuid,text,bigint) TO service_role;
COMMIT;
