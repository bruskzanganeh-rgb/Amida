BEGIN;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relname='expenses' AND c.relrowsecurity) THEN
  RAISE EXCEPTION 'Receipt attachment writes require RLS';
 END IF;
END $$;
-- Existing receipt replacement/removal routes. No identity or company writes.
GRANT UPDATE(attachment_url,file_size) ON public.expenses TO authenticated,service_role;
GRANT SELECT(attachment_url,file_size) ON public.expenses TO service_role;
COMMIT;
