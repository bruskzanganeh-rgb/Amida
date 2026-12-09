BEGIN;
ALTER TABLE public.business_owner_offers
  ADD COLUMN restart_attempt uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN restart_price text;

CREATE FUNCTION public.complete_paid_owner_restart(p_offer uuid,p_attempt uuid,p_previous text,p_contract text,
  p_customer text,p_price text,p_start timestamptz,p_end timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.business_owner_offers;
BEGIN
  IF p_contract IS NULL OR p_contract=p_previous OR p_start IS NULL OR p_end IS NULL OR p_end<=p_start THEN
    RAISE EXCEPTION 'Invalid restart period or contract';
  END IF;
  -- Take locks in the same order as the standard cutover. The nested commit
  -- validates current roles, billing accounts and deletion state in this transaction.
  SELECT * INTO o FROM public.business_owner_offers WHERE id=p_offer;
  IF NOT FOUND THEN RETURN false; END IF;
  IF o.prepared_subscription IS DISTINCT FROM p_previous OR p_previous IS NULL OR
     o.restart_attempt IS DISTINCT FROM p_attempt OR o.restart_price IS DISTINCT FROM p_price OR p_price IS NULL OR
     o.payment_customer_id IS DISTINCT FROM p_customer OR p_start<o.renewal_at THEN
    RAISE EXCEPTION 'Restart terms changed';
  END IF;
  IF NOT public.commit_business_handover(p_offer,p_previous,o.setup_intent_id,true) THEN RETURN false; END IF;
  UPDATE public.subscriptions SET stripe_subscription_id=p_contract,stripe_price_id=p_price,status='active',
    current_period_start=p_start,current_period_end=p_end
    WHERE user_id=o.successor_id AND stripe_subscription_id=p_previous AND stripe_customer_id=p_customer;
  IF NOT FOUND THEN RAISE EXCEPTION 'Restart assignment failed'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.complete_paid_owner_restart(uuid,uuid,text,text,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_paid_owner_restart(uuid,uuid,text,text,text,text,timestamptz,timestamptz) TO service_role;
COMMIT;
