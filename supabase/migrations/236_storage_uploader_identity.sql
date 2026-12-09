BEGIN;
-- Storage records its authenticated uploader on the object even when the
-- database transaction itself runs under the storage service identity.
CREATE OR REPLACE FUNCTION public.record_storage_object_company() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  companies uuid[];
BEGIN
  IF NEW.owner_id IS NOT NULL AND NEW.owner_id <> '' THEN
    SELECT array_agg(DISTINCT m.company_id) INTO companies
      FROM public.company_members m WHERE m.user_id::text = NEW.owner_id AND m.removed_at IS NULL;
  ELSE
    SELECT array_agg(DISTINCT op.company_id) INTO companies
      FROM public.account_external_operations op
      WHERE op.kind = 'storage' AND op.state = 'active'
        AND op.file_bucket = NEW.bucket_id AND op.file_path = NEW.name AND op.company_id IS NOT NULL;
  END IF;
  IF cardinality(companies) = 1 THEN
    INSERT INTO public.storage_object_companies(object_id,company_id) VALUES(NEW.id,companies[1]);
  END IF;
  RETURN NEW;
END $$;
COMMIT;
