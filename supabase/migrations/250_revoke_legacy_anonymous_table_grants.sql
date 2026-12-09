-- Public app features use their dedicated server endpoints.
-- Historical Supabase projects can retain direct anonymous grants that are
-- absent in fresh databases. Remove them without changing member policies
-- or the authenticated and service-role privileges.
BEGIN;
DO $$
DECLARE target record;
BEGIN
  FOR target IN
    SELECT n.nspname, c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  LOOP
    EXECUTE format(
      'REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM anon',
      target.nspname, target.relname
    );
  END LOOP;
END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL PRIVILEGES ON TABLES FROM anon;
COMMIT;
