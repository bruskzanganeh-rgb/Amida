BEGIN;
INSERT INTO auth.users(id,email) VALUES('a2040000-0000-4000-8000-000000000001','count-owner@example.invalid'),('a2040000-0000-4000-8000-000000000002','count-admin@example.invalid');
INSERT INTO public.clients(id,name,user_id) VALUES('a2040000-0000-4000-8000-000000000003','TEST private count','a2040000-0000-4000-8000-000000000001');
INSERT INTO public.admin_users(user_id) VALUES('a2040000-0000-4000-8000-000000000002');
SET LOCAL ROLE anon;
DO $$ BEGIN
 PERFORM * FROM public.count_by_user('clients',ARRAY['a2040000-0000-4000-8000-000000000001'::uuid]);
 RAISE EXCEPTION 'Anonymous count unexpectedly permitted';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a2040000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 PERFORM * FROM public.count_by_user('clients',ARRAY['a2040000-0000-4000-8000-000000000001'::uuid]);
 RAISE EXCEPTION 'Non-admin count unexpectedly permitted';
EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a2040000-0000-4000-8000-000000000002"}',true);
SET LOCAL ROLE authenticated;
DO $$ DECLARE n bigint; BEGIN
 SELECT count INTO n FROM public.count_by_user('clients',ARRAY['a2040000-0000-4000-8000-000000000001'::uuid]);
 IF n IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Admin count wrong'; END IF;
END $$;
RESET ROLE;
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SET LOCAL ROLE service_role;
DO $$ DECLARE n bigint; BEGIN
 SELECT count INTO n FROM public.count_by_user('clients',ARRAY['a2040000-0000-4000-8000-000000000001'::uuid]);
 IF n IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Service count wrong'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
