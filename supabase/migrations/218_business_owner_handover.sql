BEGIN;
-- A nomination is a revocable offer. Neither a nomination nor acceptance
-- changes billing or roles; payment confirmation is a separate trusted step.
CREATE TABLE public.business_owner_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL UNIQUE REFERENCES public.companies(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  successor_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_subscription text NOT NULL,
  price_id text NOT NULL,
  renewal_at timestamptz NOT NULL,
  accepted_at timestamptz,
  CHECK (owner_id <> successor_id)
);
ALTER TABLE public.business_owner_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.business_owner_offers FROM PUBLIC, anon, authenticated;
GRANT SELECT (id, company_id, owner_id, successor_id, renewal_at, accepted_at) ON public.business_owner_offers TO authenticated;
GRANT ALL ON public.business_owner_offers TO service_role;
CREATE POLICY "Participants can read their current offer" ON public.business_owner_offers FOR SELECT TO authenticated
USING (auth.uid() IN (owner_id, successor_id) AND EXISTS (
  SELECT FROM public.company_members m WHERE m.company_id=business_owner_offers.company_id
  AND m.user_id=auth.uid() AND m.removed_at IS NULL
));

CREATE FUNCTION public.nominate_business_owner(p_company uuid,p_successor uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE billing public.subscriptions; offer uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('company:'||p_company::text,138));
  PERFORM 1 FROM public.company_members WHERE company_id=p_company AND removed_at IS NULL
    AND user_id IN (auth.uid(),p_successor) ORDER BY user_id FOR UPDATE;
  IF NOT public.is_active_company_owner(p_company) OR NOT EXISTS (
    SELECT FROM public.company_members WHERE company_id=p_company AND role='member'
    AND user_id=p_successor AND removed_at IS NULL
  ) THEN RAISE EXCEPTION 'Choose an active member of your team'; END IF;
  IF EXISTS(SELECT FROM public.account_deletion_progress WHERE user_id IN (auth.uid(),p_successor)) THEN
    RAISE EXCEPTION 'Account deletion in progress';
  END IF;
  SELECT * INTO STRICT billing FROM public.subscriptions WHERE user_id=auth.uid() AND company_id=p_company FOR UPDATE;
  IF billing.plan <> 'team' OR billing.status <> 'active' OR billing.stripe_subscription_id IS NULL
    OR billing.stripe_price_id IS NULL OR billing.current_period_end IS NULL OR billing.current_period_end<=now()
    OR billing.payment_provider='apple' OR billing.pending_plan IS NOT NULL OR billing.cancel_at_period_end IS TRUE THEN
    RAISE EXCEPTION 'Resolve existing billing before starting a handover';
  END IF;
  INSERT INTO public.business_owner_offers(company_id,owner_id,successor_id,source_subscription,price_id,renewal_at)
  VALUES (p_company,auth.uid(),p_successor,billing.stripe_subscription_id,billing.stripe_price_id,billing.current_period_end)
  ON CONFLICT(company_id) DO NOTHING RETURNING id INTO offer;
  IF offer IS NULL THEN
    SELECT id INTO STRICT offer FROM public.business_owner_offers WHERE company_id=p_company AND owner_id=auth.uid()
      AND successor_id=p_successor AND source_subscription=billing.stripe_subscription_id AND price_id=billing.stripe_price_id
      AND renewal_at=billing.current_period_end;
  END IF;
  RETURN offer;
END $$;
CREATE FUNCTION public.respond_business_owner_offer(p_offer uuid,p_accept boolean)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.business_owner_offers;
BEGIN
  SELECT * INTO STRICT o FROM public.business_owner_offers WHERE id=p_offer;
  PERFORM pg_advisory_xact_lock(hashtextextended('company:'||o.company_id::text,138));
  SELECT * INTO STRICT o FROM public.business_owner_offers WHERE id=p_offer FOR UPDATE;
  IF p_accept IS FALSE AND auth.uid() IN (o.owner_id,o.successor_id) THEN
    DELETE FROM public.business_owner_offers WHERE id=p_offer;
    RETURN;
  END IF;
  IF p_accept IS DISTINCT FROM TRUE OR o.successor_id IS DISTINCT FROM auth.uid() OR o.renewal_at<=now() THEN
    RAISE EXCEPTION 'Offer unavailable';
  END IF;
  PERFORM 1 FROM public.company_members WHERE company_id=o.company_id AND removed_at IS NULL
    AND user_id IN (o.owner_id,o.successor_id) ORDER BY user_id FOR UPDATE;
  IF NOT EXISTS(SELECT FROM public.company_members WHERE company_id=o.company_id AND user_id=o.successor_id AND role='member' AND removed_at IS NULL)
    OR NOT EXISTS(SELECT FROM public.company_members WHERE company_id=o.company_id AND user_id=o.owner_id AND role='owner' AND removed_at IS NULL)
    OR EXISTS(SELECT FROM public.account_deletion_progress WHERE user_id IN (o.owner_id,o.successor_id))
    OR NOT EXISTS(SELECT FROM public.subscriptions WHERE user_id=o.owner_id AND company_id=o.company_id
      AND plan='team' AND status='active' AND stripe_subscription_id=o.source_subscription AND stripe_price_id=o.price_id
      AND current_period_end=o.renewal_at AND pending_plan IS NULL AND cancel_at_period_end IS NOT TRUE)
  THEN RAISE EXCEPTION 'Team or billing changed'; END IF;
  UPDATE public.business_owner_offers SET accepted_at=coalesce(accepted_at,now()) WHERE id=o.id;
END $$;
REVOKE ALL ON FUNCTION public.nominate_business_owner(uuid,uuid),public.respond_business_owner_offer(uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.nominate_business_owner(uuid,uuid),public.respond_business_owner_offer(uuid,boolean) TO authenticated;
COMMIT;
