-- Run only against the synthetic rehearsal DB. All fixtures roll back.
\set ON_ERROR_STOP on
BEGIN;
SELECT id AS actor FROM auth.users LIMIT 1 \gset
SELECT gen_random_uuid() AS error_id, gen_random_uuid() AS category_id, gen_random_uuid() AS instrument_id \gset
INSERT INTO public.client_errors (id,error_message) VALUES (:'error_id','release rehearsal');
INSERT INTO public.admin_users (user_id) VALUES (:'actor') ON CONFLICT (user_id) DO NOTHING;
SELECT set_config('request.jwt.claim.sub', :'actor', true) IS NOT NULL AS session_ready;
SET LOCAL ROLE authenticated;
SELECT 1 / count(*) AS admin_read FROM public.client_errors WHERE id=:'error_id';
WITH deleted AS (DELETE FROM public.client_errors WHERE id=:'error_id' RETURNING id)
SELECT 1 / count(*) AS admin_delete FROM deleted;
INSERT INTO public.instrument_categories (id,name,slug,sort_order) VALUES (:'category_id','Release rehearsal',:'category_id',1);
INSERT INTO public.instruments (id,name,category_id,sort_order) VALUES (:'instrument_id','Release rehearsal',:'category_id',1);
WITH edited AS (UPDATE public.instruments SET sort_order=2 WHERE id=:'instrument_id' RETURNING id)
SELECT 1 / count(*) AS instrument_update FROM edited;
WITH edited AS (UPDATE public.instrument_categories SET sort_order=2 WHERE id=:'category_id' RETURNING id)
SELECT 1 / count(*) AS category_update FROM edited;
WITH deleted AS (DELETE FROM public.instruments WHERE id=:'instrument_id' RETURNING id)
SELECT 1 / count(*) AS instrument_delete FROM deleted;
WITH deleted AS (DELETE FROM public.instrument_categories WHERE id=:'category_id' RETURNING id)
SELECT 1 / count(*) AS category_delete FROM deleted;
ROLLBACK;
