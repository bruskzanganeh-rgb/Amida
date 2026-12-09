BEGIN;
CREATE FUNCTION public.refresh_stripe_checkout_preparation(p_user_id uuid, p_attempt_id uuid)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH refreshed AS (
    UPDATE public.subscription_purchase_attempts SET prepare_until=clock_timestamp()+interval '90 seconds'
    WHERE user_id=p_user_id AND attempt_id=p_attempt_id AND provider='stripe' AND prepare_until>clock_timestamp()
    RETURNING 1
  ) SELECT EXISTS (SELECT FROM refreshed);
$$;
REVOKE ALL ON FUNCTION public.refresh_stripe_checkout_preparation(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_stripe_checkout_preparation(uuid,uuid) TO service_role;
COMMIT;
