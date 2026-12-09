BEGIN;
INSERT INTO public.platform_config(key,value) VALUES ('release_secret_probe','not-a-real-secret'),('branding_name','TEST branding'),('free_secret_probe','not-a-real-secret') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.platform_config WHERE key IN ('release_secret_probe','free_secret_probe')) THEN RAISE EXCEPTION 'Secret readable by ordinary user'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.platform_config WHERE key='branding_name') THEN RAISE EXCEPTION 'Branding hidden'; END IF;
END $$;
RESET ROLE;
-- Verify row policies even if an installation grants anon table SELECT.
-- This temporary grant is rolled back, never applied by the migration.
GRANT SELECT ON public.platform_config, public.admin_users TO anon;
SET LOCAL ROLE anon;
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.platform_config WHERE key IN ('release_secret_probe','free_secret_probe')) THEN RAISE EXCEPTION 'Secret readable anonymously'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.platform_config WHERE key='branding_name') THEN RAISE EXCEPTION 'Public branding hidden'; END IF;
END $$;
RESET ROLE;
-- Disposable authenticated administrator; no existing account is promoted.
DO $$ DECLARE test_user uuid := gen_random_uuid(); BEGIN
 INSERT INTO auth.users(id,email) VALUES(test_user,'config-policy-'||test_user||'@example.invalid');
 INSERT INTO public.admin_users(user_id) VALUES(test_user);
 PERFORM set_config('request.jwt.claim.sub',test_user::text,true);
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_config WHERE key='release_secret_probe') THEN RAISE EXCEPTION 'Administrator cannot read configuration'; END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.platform_config WHERE key='release_secret_probe') THEN RAISE EXCEPTION 'Server config unreadable'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
