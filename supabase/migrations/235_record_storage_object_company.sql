BEGIN;
-- Bind the storage object itself at creation. Its UUID distinguishes a new
-- upload from a deleted object that previously occupied the same path.
CREATE TABLE public.storage_object_companies (
  object_id uuid PRIMARY KEY REFERENCES storage.objects(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE
);
ALTER TABLE public.storage_object_companies ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storage_object_companies FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.record_storage_object_company() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  companies uuid[];
BEGIN
  IF auth.role() = 'authenticated' THEN
    SELECT array_agg(DISTINCT m.company_id) INTO companies
      FROM public.company_members m WHERE m.user_id = auth.uid() AND m.removed_at IS NULL;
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
REVOKE ALL ON FUNCTION public.record_storage_object_company() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER record_storage_object_company AFTER INSERT ON storage.objects
FOR EACH ROW WHEN (NEW.bucket_id IN ('expenses','gig-attachments','company-documents'))
EXECUTE FUNCTION public.record_storage_object_company();
COMMIT;
