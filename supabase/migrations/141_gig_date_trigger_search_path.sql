BEGIN;
-- These invoker triggers also run inside security-definer transactions whose
-- search_path is empty. Resolve app tables explicitly through a fixed path.
ALTER FUNCTION public.update_gig_date_summary() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.update_gig_date_summary_stmt() SET search_path = pg_catalog, public, pg_temp;
ALTER FUNCTION public.update_gig_date_summary_delete() SET search_path = pg_catalog, public, pg_temp;
COMMIT;
