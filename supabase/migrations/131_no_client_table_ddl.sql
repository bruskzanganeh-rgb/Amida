-- Client roles never need to empty entire tables or install database triggers.
-- TRUNCATE is not constrained by row-level security. Preserve normal DELETE
-- operations (which are constrained by their existing policies).
BEGIN;
DO $$ DECLARE target record; BEGIN
 FOR target IN SELECT n.nspname,c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') LOOP
  EXECUTE format('REVOKE TRUNCATE, TRIGGER ON TABLE %I.%I FROM anon, authenticated',target.nspname,target.relname);
 END LOOP;
END $$;
-- Migrations run as the app schema owner; prevent the same implicit grants on
-- subsequently created tables. No server-role privileges are changed.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, TRIGGER ON TABLES FROM anon, authenticated;
COMMIT;
