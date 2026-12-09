BEGIN;
GRANT SELECT (id, name, slug, sort_order) ON public.instrument_categories TO service_role;
GRANT SELECT (user_id, category_id), INSERT (user_id, category_id), DELETE
  ON public.user_categories TO service_role;
COMMIT;
