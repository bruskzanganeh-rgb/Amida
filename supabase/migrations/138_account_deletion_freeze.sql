BEGIN;
ALTER TABLE public.account_deletion_progress ADD COLUMN frozen_at timestamptz, ADD COLUMN company_id uuid;

CREATE FUNCTION public.freeze_account_deletion(p_user_id uuid,p_token uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.account_deletion_progress%ROWTYPE; cid uuid; member_role text; lock_key text;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT company_id,role INTO cid,member_role FROM public.company_members WHERE user_id=p_user_id;
 -- Historical/removed memberships also matter: never silently erase shared history.
 IF cid IS NOT NULL AND (member_role<>'owner' OR EXISTS(SELECT 1 FROM public.company_members WHERE company_id=cid AND user_id<>p_user_id)) THEN
  RAISE EXCEPTION 'Shared company history requires resolution' USING ERRCODE='42501';
 END IF;
 FOR lock_key IN SELECT value FROM unnest(ARRAY['user:'||p_user_id::text,'company:'||cid::text]) value WHERE value IS NOT NULL ORDER BY value LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended(lock_key,138));
 END LOOP;
 IF EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND (company_id IS DISTINCT FROM cid OR role<>'owner' OR removed_at IS NOT NULL))
 OR (cid IS NOT NULL AND EXISTS(SELECT 1 FROM public.company_members WHERE company_id=cid AND user_id<>p_user_id)) THEN
  RAISE EXCEPTION 'Company membership changed' USING ERRCODE='40001';
 END IF;
 SELECT * INTO job FROM public.account_deletion_progress WHERE user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR p_token IS NULL OR job.lease_token IS DISTINCT FROM p_token OR job.lease_until<=clock_timestamp() OR job.step<>0 THEN
  RAISE EXCEPTION 'Deletion lease unavailable' USING ERRCODE='40001';
 END IF;
 IF job.frozen_at IS NOT NULL AND job.company_id IS DISTINCT FROM cid THEN RAISE EXCEPTION 'Deletion scope changed' USING ERRCODE='40001'; END IF;
 UPDATE public.account_deletion_progress SET frozen_at=coalesce(frozen_at,clock_timestamp()),company_id=cid WHERE user_id=p_user_id;
 RETURN jsonb_build_object('frozen',true,'company_id',cid);
END $$;
REVOKE ALL ON FUNCTION public.freeze_account_deletion(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.freeze_account_deletion(uuid,uuid) TO service_role;

CREATE FUNCTION public.guard_account_deletion_write() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE old_data jsonb:='{}'; new_data jsonb:='{}'; keys text[]; lock_key text; job public.account_deletion_progress%ROWTYPE;
BEGIN
 IF TG_OP<>'INSERT' THEN old_data:=to_jsonb(OLD); END IF;
 IF TG_OP<>'DELETE' THEN new_data:=to_jsonb(NEW); END IF;
 keys:=ARRAY[
  'user:'||(old_data->>'user_id'),'user:'||(new_data->>'user_id'),
  'user:'||(old_data->>'invited_by'),'user:'||(new_data->>'invited_by'),
  'user:'||(old_data->>'created_by'),'user:'||(new_data->>'created_by'),
  'company:'||(old_data->>'company_id'),'company:'||(new_data->>'company_id')
 ];
 IF TG_TABLE_NAME='companies' THEN keys:=keys||ARRAY['company:'||(old_data->>'id'),'company:'||(new_data->>'id')]; END IF;
 FOR lock_key IN SELECT DISTINCT value FROM unnest(keys) value WHERE value IS NOT NULL ORDER BY value LOOP
  PERFORM pg_advisory_xact_lock_shared(hashtextextended(lock_key,138));
 END LOOP;
 FOR job IN SELECT * FROM public.account_deletion_progress p WHERE p.frozen_at IS NOT NULL AND p.step<4
  AND ('user:'||p.user_id::text=ANY(keys) OR 'company:'||p.company_id::text=ANY(keys)) LOOP
  -- Only a transactional server cleanup RPC with the current lease may write.
  IF auth.role() IS DISTINCT FROM 'service_role' OR job.lease_token IS NULL
    OR job.lease_token::text IS DISTINCT FROM current_setting('amida.deletion_lease',true)
    OR job.lease_until<=clock_timestamp() THEN
   RAISE EXCEPTION 'Account deletion is in progress' USING ERRCODE='55000';
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_account_deletion_write() FROM PUBLIC,anon,authenticated;
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['companies','company_members','company_invitations','company_settings','subscriptions','clients','contacts','gigs','gig_dates','gig_attachments','gig_types','positions','invoices','invoice_lines','invoice_gigs','invoice_creation_requests','invoice_reminders','expenses','company_documents','supplier_aliases','api_keys','user_categories','user_instruments','organization_members','usage_tracking','exchange_rates','invitation_codes'] LOOP
  EXECUTE format('CREATE TRIGGER guard_account_deletion_write BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.guard_account_deletion_write()',tbl);
 END LOOP;
END $$;
COMMIT;
