BEGIN;
-- Commit the verified invoice period in the same transaction as the new owner.

CREATE FUNCTION public.complete_renewed_business_handover_with_capacity(p_offer uuid,p_contract text,p_confirmed_intent text,p_start timestamptz,p_end timestamptz,p_max_price text,p_max_end timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.business_owner_offers;
BEGIN
  SELECT * INTO o FROM public.business_owner_offers WHERE id=p_offer;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT public.complete_renewed_business_handover(p_offer,p_contract,p_confirmed_intent,p_start,p_end) THEN RETURN false; END IF;
  IF p_max_price IS NOT NULL THEN
    IF p_max_price IS DISTINCT FROM o.price_id OR p_max_end IS NULL OR p_max_end<=p_start OR
       NOT public.record_paid_max_period(p_contract,o.payment_customer_id,p_max_price,least(p_max_end,p_end)) THEN
      RAISE EXCEPTION 'Paid Max period could not be assigned';
    END IF;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.complete_renewed_business_handover_with_capacity(uuid,text,text,timestamptz,timestamptz,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_renewed_business_handover_with_capacity(uuid,text,text,timestamptz,timestamptz,text,timestamptz) TO service_role;

CREATE FUNCTION public.complete_paid_owner_restart_with_capacity(p_offer uuid,p_attempt uuid,p_previous text,p_contract text,p_customer text,p_price text,p_start timestamptz,p_end timestamptz,p_max_price text,p_max_end timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.business_owner_offers;
BEGIN
  SELECT * INTO o FROM public.business_owner_offers WHERE id=p_offer;
  IF NOT FOUND THEN RETURN false; END IF;
  IF NOT public.complete_paid_owner_restart(p_offer,p_attempt,p_previous,p_contract,p_customer,p_price,p_start,p_end) THEN RETURN false; END IF;
  IF p_max_price IS NOT NULL THEN
    IF p_max_price IS DISTINCT FROM p_price OR p_max_end IS NULL OR p_max_end<=p_start OR
       NOT public.record_paid_max_period(p_contract,p_customer,p_max_price,least(p_max_end,p_end)) THEN
      RAISE EXCEPTION 'Paid Max period could not be assigned';
    END IF;
  END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.complete_paid_owner_restart_with_capacity(uuid,uuid,text,text,text,text,timestamptz,timestamptz,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_paid_owner_restart_with_capacity(uuid,uuid,text,text,text,text,timestamptz,timestamptz,text,timestamptz) TO service_role;
COMMIT;
