BEGIN;
-- The deployed schema contains this legacy helper outside the migration history.
-- Preserve administrator statistics, but never expose cross-user counts publicly.
CREATE OR REPLACE FUNCTION public.count_by_user(table_name text, user_ids uuid[])
RETURNS TABLE(user_id uuid, count bigint)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND NOT COALESCE(public.is_admin(auth.uid()),false) THEN
    RAISE EXCEPTION 'Administrator access required' USING ERRCODE='42501';
  END IF;
  RETURN QUERY EXECUTE format(
    'SELECT user_id, COUNT(*)::BIGINT FROM public.%I WHERE user_id = ANY($1) GROUP BY user_id',
    table_name
  ) USING user_ids;
END;
$$;
REVOKE ALL ON FUNCTION public.count_by_user(text,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.count_by_user(text,uuid[]) TO authenticated,service_role;
COMMIT;
