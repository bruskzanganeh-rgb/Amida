BEGIN;
CREATE TABLE public.receipt_file_deletions(path text PRIMARY KEY,started_at timestamptz NOT NULL DEFAULT now(),removed_at timestamptz);
ALTER TABLE public.receipt_file_deletions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.receipt_file_deletions FROM PUBLIC,anon,authenticated,service_role;
-- Normalize raw keys and storage URLs, including percent-encoded URLs. Origin
-- differences are conservative: a matching key protects the file from removal.
CREATE FUNCTION public.receipt_reference_key(value text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE key text; bytes bytea:=''::bytea; pos integer:=1; ch text;
BEGIN
 IF value IS NULL OR value='' THEN RETURN NULL; END IF;
 IF value ~ '^https?://' THEN
  IF value !~ '^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/expenses/' THEN RETURN NULL; END IF;
  key:=regexp_replace(split_part(split_part(value,'?',1),'#',1),'^https?://[^/]+/storage/v1/object/(public|sign|authenticated)/expenses/','');
  WHILE pos<=length(key) LOOP
   ch:=substr(key,pos,1);
   IF ch='%' THEN
    IF substr(key,pos+1,2) !~ '^[0-9A-Fa-f]{2}$' THEN RETURN NULL; END IF;
    bytes:=bytes||decode(substr(key,pos+1,2),'hex');pos:=pos+3;
   ELSE bytes:=bytes||convert_to(ch,'UTF8');pos:=pos+1; END IF;
  END LOOP;
  key:=convert_from(bytes,'UTF8');
 ELSE key:=value; END IF;
 RETURN key;
EXCEPTION WHEN character_not_in_repertoire OR untranslatable_character THEN RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.receipt_reference_key(text) FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION public.guard_retired_receipt_reference() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE values_to_check text[]; key text;
BEGIN
 IF TG_TABLE_NAME='expenses' THEN values_to_check:=ARRAY[NEW.attachment_url,NEW.file_url];
 ELSIF TG_TABLE_NAME='invoices' THEN values_to_check:=ARRAY[NEW.original_pdf_url,NEW.pdf_url];
 ELSE
  IF NEW.file_bucket IS DISTINCT FROM 'expenses' THEN RETURN NEW; END IF;
  values_to_check:=ARRAY[NEW.file_path];
 END IF;
 FOR key IN SELECT DISTINCT public.receipt_reference_key(v) FROM unnest(values_to_check)v WHERE public.receipt_reference_key(v) IS NOT NULL ORDER BY 1 LOOP
  PERFORM pg_advisory_xact_lock_shared(hashtextextended('receipt:'||key,152));
  IF EXISTS(SELECT 1 FROM public.receipt_file_deletions WHERE path=key) THEN
   RAISE EXCEPTION 'Receipt file is being retired; upload a new file' USING ERRCODE='55000';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_retired_receipt_reference() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER guard_retired_receipt BEFORE INSERT OR UPDATE OF attachment_url,file_url ON public.expenses FOR EACH ROW EXECUTE FUNCTION public.guard_retired_receipt_reference();
CREATE TRIGGER guard_retired_receipt BEFORE INSERT OR UPDATE OF original_pdf_url,pdf_url ON public.invoices FOR EACH ROW EXECUTE FUNCTION public.guard_retired_receipt_reference();
CREATE TRIGGER guard_retired_receipt BEFORE INSERT OR UPDATE OF file_bucket,file_path ON public.account_external_operations FOR EACH ROW EXECUTE FUNCTION public.guard_retired_receipt_reference();
CREATE FUNCTION public.begin_receipt_file_retirement(p_path text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 IF p_path IS NULL OR p_path='' OR p_path LIKE '/%' OR p_path ~ '(^|/)\.\.(/|$)' THEN RAISE EXCEPTION 'Invalid path' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('receipt:'||p_path,152));
 IF NOT EXISTS(SELECT 1 FROM public.receipt_file_retirements WHERE public.receipt_reference_key(old_url)=p_path) THEN
  RAISE EXCEPTION 'Retirement journal required' USING ERRCODE='42501';
 END IF;
 IF EXISTS(SELECT 1 FROM (
  SELECT attachment_url value FROM public.expenses UNION ALL SELECT file_url FROM public.expenses
  UNION ALL SELECT original_pdf_url FROM public.invoices UNION ALL SELECT pdf_url FROM public.invoices
  UNION ALL SELECT file_path FROM public.account_external_operations WHERE file_bucket='expenses' AND state<>'finished'
 ) refs WHERE public.receipt_reference_key(value)=p_path) THEN RETURN false; END IF;
 INSERT INTO public.receipt_file_deletions(path) VALUES(p_path) ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
CREATE FUNCTION public.finish_receipt_file_retirement(p_path text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 UPDATE public.receipt_file_deletions SET removed_at=coalesce(removed_at,clock_timestamp()) WHERE path=p_path;
 IF NOT FOUND THEN RAISE EXCEPTION 'Retirement authorization required' USING ERRCODE='42501'; END IF;
 UPDATE public.receipt_file_retirements SET removed_at=coalesce(removed_at,clock_timestamp()) WHERE public.receipt_reference_key(old_url)=p_path;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.begin_receipt_file_retirement(text),public.finish_receipt_file_retirement(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.begin_receipt_file_retirement(text),public.finish_receipt_file_retirement(text) TO service_role;
COMMIT;
