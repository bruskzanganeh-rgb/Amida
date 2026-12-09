BEGIN;
-- The verified admin route writes with the server role. Browser roles retain
-- their existing read policy and must never receive configuration write access.
GRANT INSERT (key, value, updated_at), UPDATE (key, value, updated_at)
  ON public.platform_config TO service_role;
COMMIT;
