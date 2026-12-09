BEGIN;
CREATE FUNCTION public.complete_renewed_business_handover(
  p_offer uuid,p_contract text,p_confirmed_intent text,p_start timestamptz,p_end timestamptz
) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.business_owner_offers;
BEGIN
  SELECT * INTO o FROM public.business_owner_offers WHERE id=p_offer;
  IF NOT FOUND THEN RETURN false; END IF;
  IF o.prepared_subscription IS DISTINCT FROM p_contract OR p_start IS NULL OR p_end IS NULL
    OR p_start < o.renewal_at OR p_end <= p_start THEN
    RAISE EXCEPTION 'Renewed contract period mismatch';
  END IF;
  IF NOT public.commit_business_handover(p_offer,p_contract,p_confirmed_intent,true) THEN RETURN false; END IF;
  UPDATE public.subscriptions SET status='active',current_period_start=p_start,current_period_end=p_end
    WHERE user_id=o.successor_id AND stripe_subscription_id=p_contract;
  IF NOT FOUND THEN RAISE EXCEPTION 'Renewed contract was not assigned'; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.complete_renewed_business_handover(uuid,text,text,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.complete_renewed_business_handover(uuid,text,text,timestamptz,timestamptz) TO service_role;
COMMIT;
