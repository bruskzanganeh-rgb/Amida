BEGIN;

-- A new purchase must choose one billing provider before either checkout opens.
-- Keep this separate from entitlements: reserving a checkout never grants access.
CREATE TABLE public.subscription_purchase_attempts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  provider text NOT NULL CHECK (provider IN ('apple', 'stripe')),
  started_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.subscription_purchase_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.subscription_purchase_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.subscription_purchase_attempts TO service_role;

CREATE FUNCTION public.reserve_subscription_purchase(p_user_id uuid, p_attempt_id uuid, p_provider text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH reservation AS (
    INSERT INTO public.subscription_purchase_attempts AS attempt (user_id, attempt_id, provider)
    VALUES (p_user_id, p_attempt_id, p_provider)
    ON CONFLICT (user_id) DO UPDATE SET attempt_id = EXCLUDED.attempt_id
      WHERE attempt.attempt_id = EXCLUDED.attempt_id AND attempt.provider = EXCLUDED.provider
    RETURNING 1
  ) SELECT EXISTS (SELECT FROM reservation);
$$;

CREATE FUNCTION public.release_subscription_purchase(p_user_id uuid, p_attempt_id uuid, p_provider text)
RETURNS boolean LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path = '' AS $$
  WITH released AS (
    DELETE FROM public.subscription_purchase_attempts
    WHERE user_id = p_user_id AND attempt_id = p_attempt_id AND provider = p_provider
    RETURNING 1
  ) SELECT EXISTS (SELECT FROM released);
$$;

REVOKE ALL ON FUNCTION public.reserve_subscription_purchase(uuid,uuid,text),
  public.release_subscription_purchase(uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_subscription_purchase(uuid,uuid,text),
  public.release_subscription_purchase(uuid,uuid,text) TO service_role;
COMMIT;
