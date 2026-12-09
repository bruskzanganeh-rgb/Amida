BEGIN;
CREATE TABLE public.document_file_deletions(path text PRIMARY KEY,started_at timestamptz NOT NULL DEFAULT now(),removed_at timestamptz);
ALTER TABLE public.document_file_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.document_file_deletions FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.guard_retired_document_reference() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='account_external_operations' THEN
  IF NEW.file_bucket IS DISTINCT FROM 'company-documents' THEN RETURN NEW; END IF;
 END IF;
 IF NEW.file_path IS NULL THEN RETURN NEW; END IF;
 PERFORM pg_advisory_xact_lock_shared(hashtextextended('document:'||NEW.file_path,169));
 IF EXISTS(SELECT 1 FROM public.document_file_deletions WHERE path=NEW.file_path) THEN
  RAISE EXCEPTION 'Document file is being retired; upload a new file' USING ERRCODE='55000';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_retired_document_reference() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_retired_document BEFORE INSERT OR UPDATE OF file_path ON public.company_documents FOR EACH ROW EXECUTE FUNCTION public.guard_retired_document_reference();
CREATE TRIGGER guard_retired_document BEFORE INSERT OR UPDATE OF file_bucket,file_path ON public.account_external_operations FOR EACH ROW EXECUTE FUNCTION public.guard_retired_document_reference();
CREATE FUNCTION public.begin_abandoned_document_cleanup(p_user_id uuid,p_operation_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Operation unavailable' USING ERRCODE='42501'; END IF;
 -- An uncertain upload response is not enough: the upload must have finished.
 IF op.state<>'uncertain' OR op.kind<>'storage' OR op.file_bucket IS DISTINCT FROM 'company-documents'
 OR op.file_path IS NULL OR op.upload_confirmed_at IS NULL THEN RETURN NULL; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND company_id=op.company_id AND removed_at IS NULL) THEN RETURN NULL; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('document:'||op.file_path,169));
 IF EXISTS(SELECT 1 FROM public.company_documents WHERE file_path=op.file_path)
 OR EXISTS(SELECT 1 FROM public.account_external_operations WHERE file_bucket='company-documents'
  AND file_path=op.file_path AND state<>'finished' AND id<>op.id) THEN RETURN NULL; END IF;
 -- The existing reference trigger rejects any delayed save after this fence.
 INSERT INTO public.document_file_deletions(path) VALUES(op.file_path) ON CONFLICT DO NOTHING;
 RETURN op.file_path;
END $$;
CREATE FUNCTION public.finish_abandoned_document_cleanup(p_user_id uuid,p_operation_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE op public.account_external_operations;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO op FROM public.account_external_operations WHERE id=p_operation_id AND user_id=p_user_id FOR UPDATE;
 IF NOT FOUND OR op.file_bucket IS DISTINCT FROM 'company-documents' OR op.upload_confirmed_at IS NULL THEN
  RAISE EXCEPTION 'Confirmed document upload required' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.document_file_deletions WHERE path=op.file_path)
 OR EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='company-documents' AND name=op.file_path) THEN RETURN false; END IF;
 UPDATE public.document_file_deletions SET removed_at=coalesce(removed_at,clock_timestamp()) WHERE path=op.file_path;
 UPDATE public.account_external_operations SET state='finished',updated_at=clock_timestamp() WHERE id=op.id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.begin_abandoned_document_cleanup(uuid,uuid),public.finish_abandoned_document_cleanup(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_abandoned_document_cleanup(uuid,uuid),public.finish_abandoned_document_cleanup(uuid,uuid) TO service_role;
COMMIT;
