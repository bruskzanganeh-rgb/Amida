BEGIN;
CREATE OR REPLACE FUNCTION public.is_admin(uid uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$ SELECT EXISTS (SELECT 1 FROM public.admin_users WHERE user_id = uid); $$;
CREATE OR REPLACE FUNCTION public.admin_set_user_tier(
  admin_uid UUID,
  target_user_id UUID,
  new_plan public.subscription_plan
)
RETURNS BOOLEAN AS $$
DECLARE
  target_company_id UUID;
BEGIN
  IF NOT public.is_admin(admin_uid) OR (auth.role() IS DISTINCT FROM 'service_role' AND auth.uid() IS DISTINCT FROM admin_uid) THEN
    RETURN FALSE;
  END IF;

  SELECT company_id INTO target_company_id
  FROM public.subscriptions WHERE user_id = target_user_id;

  IF target_company_id IS NOT NULL THEN
    UPDATE public.subscriptions
    SET plan = new_plan, updated_at = NOW(), admin_override = TRUE
    WHERE company_id = target_company_id;
  ELSE
    UPDATE public.subscriptions
    SET plan = new_plan, updated_at = NOW(), admin_override = TRUE
    WHERE user_id = target_user_id;
  END IF;

  RETURN FOUND;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''; 

CREATE OR REPLACE FUNCTION public.admin_user_stats(p_user_ids uuid[])
RETURNS TABLE(
  user_id uuid,
  invoice_count bigint,
  client_count bigint,
  position_count bigint,
  gig_type_count bigint,
  expense_count bigint,
  gig_count bigint
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT
    u.id AS user_id,
    COALESCE(i.cnt, 0) AS invoice_count,
    COALESCE(c.cnt, 0) AS client_count,
    COALESCE(p.cnt, 0) AS position_count,
    COALESCE(g.cnt, 0) AS gig_type_count,
    COALESCE(e.cnt, 0) AS expense_count,
    COALESCE(gi.cnt, 0) AS gig_count
  FROM unnest(p_user_ids) AS u(id)
  LEFT JOIN (SELECT invoices.user_id, count(*) AS cnt FROM public.invoices WHERE invoices.user_id = ANY(p_user_ids) GROUP BY invoices.user_id) i ON i.user_id = u.id
  LEFT JOIN (SELECT clients.user_id, count(*) AS cnt FROM public.clients WHERE clients.user_id = ANY(p_user_ids) GROUP BY clients.user_id) c ON c.user_id = u.id
  LEFT JOIN (SELECT positions.user_id, count(*) AS cnt FROM public.positions WHERE positions.user_id = ANY(p_user_ids) GROUP BY positions.user_id) p ON p.user_id = u.id
  LEFT JOIN (SELECT gig_types.user_id, count(*) AS cnt FROM public.gig_types WHERE gig_types.user_id = ANY(p_user_ids) GROUP BY gig_types.user_id) g ON g.user_id = u.id
  LEFT JOIN (SELECT expenses.user_id, count(*) AS cnt FROM public.expenses WHERE expenses.user_id = ANY(p_user_ids) GROUP BY expenses.user_id) e ON e.user_id = u.id
  LEFT JOIN (SELECT gigs.user_id, count(*) AS cnt FROM public.gigs WHERE gigs.user_id = ANY(p_user_ids) GROUP BY gigs.user_id) gi ON gi.user_id = u.id
  WHERE auth.role() = 'service_role' OR public.is_admin(auth.uid());
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_tier FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.admin_user_stats FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_tier TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_user_stats TO authenticated, service_role;
COMMIT;
