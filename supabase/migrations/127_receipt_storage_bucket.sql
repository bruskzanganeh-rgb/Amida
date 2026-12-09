-- Fresh installs previously created receipt policies but not their bucket.
-- Signed receipt access is served by /api/expenses/:id/attachment.
-- Never silently change visibility of an existing deployment's bucket.
BEGIN;
INSERT INTO storage.buckets (id, name, public)
VALUES ('expenses', 'expenses', false)
ON CONFLICT (id) DO NOTHING;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'expenses' AND public) THEN
    RAISE EXCEPTION 'Existing expenses bucket is public; review receipt URL access before migrating';
  END IF;
END;
$$;
COMMIT;
