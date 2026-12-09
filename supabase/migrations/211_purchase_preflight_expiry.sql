BEGIN;
-- NULL means the store may already be processing the purchase. Preserve legacy rows.
ALTER TABLE public.subscription_purchase_attempts ADD COLUMN prepare_until timestamptz;

CREATE FUNCTION public.claim_subscription_purchase(p_user_id uuid, p_attempt_id uuid, p_provider text, p_prepare boolean)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH claimed AS (
    INSERT INTO public.subscription_purchase_attempts AS a (user_id,attempt_id,provider,prepare_until)
    VALUES (p_user_id,p_attempt_id,p_provider,CASE WHEN p_prepare THEN clock_timestamp()+interval '90 seconds' END)
    ON CONFLICT (user_id) DO UPDATE SET
      attempt_id=EXCLUDED.attempt_id, provider=EXCLUDED.provider,
      started_at=CASE WHEN a.attempt_id=EXCLUDED.attempt_id THEN a.started_at ELSE EXCLUDED.started_at END,
      prepare_until=CASE WHEN a.attempt_id=EXCLUDED.attempt_id THEN a.prepare_until ELSE EXCLUDED.prepare_until END
    WHERE (a.attempt_id=EXCLUDED.attempt_id AND a.provider=EXCLUDED.provider
           AND (a.prepare_until IS NOT NULL)=p_prepare AND (a.prepare_until IS NULL OR a.prepare_until>clock_timestamp()))
       OR (a.attempt_id<>EXCLUDED.attempt_id AND a.prepare_until<=clock_timestamp())
    RETURNING 1
  ) SELECT EXISTS (SELECT FROM claimed);
$$;

CREATE OR REPLACE FUNCTION public.reserve_subscription_purchase(p_user_id uuid, p_attempt_id uuid, p_provider text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.claim_subscription_purchase(p_user_id,p_attempt_id,p_provider,false);
$$;

CREATE FUNCTION public.activate_subscription_purchase(p_user_id uuid,p_attempt_id uuid,p_provider text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH activated AS (
    UPDATE public.subscription_purchase_attempts SET prepare_until=NULL
    WHERE user_id=p_user_id AND attempt_id=p_attempt_id AND provider=p_provider AND prepare_until>clock_timestamp()
    RETURNING 1
  ) SELECT EXISTS (SELECT FROM activated);
$$;
REVOKE ALL ON FUNCTION public.claim_subscription_purchase(uuid,uuid,text,boolean),
  public.activate_subscription_purchase(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_subscription_purchase(uuid,uuid,text,boolean),
  public.activate_subscription_purchase(uuid,uuid,text) TO service_role;
COMMIT;
