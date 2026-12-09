BEGIN;
-- Reserve room for the lower tier before requesting a change at Stripe.
CREATE FUNCTION public.reserve_standard_team_capacity(p_owner uuid,p_contract text,p_max_price text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  billing public.subscriptions;
  company uuid;
  allowed integer;
  occupied integer;
  invited integer;
BEGIN
  SELECT company_id INTO STRICT company FROM public.subscriptions WHERE user_id=p_owner;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(company::text,228));
  SELECT * INTO STRICT billing FROM public.subscriptions WHERE user_id=p_owner FOR UPDATE;
  IF company IS NULL OR billing.company_id IS DISTINCT FROM company OR
     p_contract IS NULL OR billing.stripe_subscription_id IS DISTINCT FROM p_contract OR
     p_max_price IS NULL OR billing.stripe_price_id IS DISTINCT FROM p_max_price OR
     billing.plan <> 'team' OR billing.status <> 'active' OR
     coalesce(billing.pending_plan,'') NOT IN ('','team-standard-preparing','team-standard') OR
     NOT EXISTS (SELECT FROM public.company_members WHERE company_id=company AND user_id=p_owner
                 AND role='owner' AND removed_at IS NULL) THEN
    RAISE EXCEPTION 'Business subscription changed';
  END IF;
  SELECT legacy_seats INTO allowed FROM public.company_seat_entitlements WHERE company_id=company;
  SELECT count(*) INTO occupied FROM public.company_members WHERE company_id=company AND removed_at IS NULL;
  SELECT count(*) INTO invited FROM public.company_invitations WHERE company_id=company
    AND used_by IS NULL AND expires_at>now();
  IF occupied+invited>coalesce(allowed,2) THEN RETURN false; END IF;
  UPDATE public.subscriptions SET pending_plan='team-standard-preparing'
    WHERE user_id=p_owner AND pending_plan IS NULL;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.reserve_standard_team_capacity(uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_standard_team_capacity(uuid,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_company_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  capacity integer;
  occupied integer;
  reserved integer;
BEGIN
  IF TG_TABLE_NAME = 'company_members' THEN
    IF NEW.removed_at IS NOT NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      IF OLD.company_id = NEW.company_id AND OLD.removed_at IS NULL THEN RETURN NEW; END IF;
    END IF;
  END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(NEW.company_id::text, 228));
  SELECT greatest(legacy_seats, CASE WHEN paid_max_until > now() AND EXISTS (
    SELECT 1 FROM public.subscriptions s JOIN public.company_members owner
      ON owner.company_id = s.company_id AND owner.user_id = s.user_id
      AND owner.role = 'owner' AND owner.removed_at IS NULL
    WHERE s.company_id = NEW.company_id AND s.stripe_subscription_id = paid_max_contract
      AND s.stripe_price_id = paid_max_price
      AND coalesce(s.pending_plan,'') NOT IN ('team-standard-preparing','team-standard')
      AND s.plan = 'team' AND s.status IN ('active','trialing')
  ) THEN 10 ELSE 2 END)
    INTO capacity FROM public.company_seat_entitlements WHERE company_id = NEW.company_id;
  capacity := coalesce(capacity, 2);
  SELECT count(*) INTO occupied FROM public.company_members
    WHERE company_id = NEW.company_id AND removed_at IS NULL;
  IF TG_TABLE_NAME = 'company_invitations' THEN
    SELECT count(*) INTO reserved FROM public.company_invitations WHERE company_id = NEW.company_id
      AND used_by IS NULL AND expires_at > now();
    IF occupied + reserved >= capacity THEN
      RAISE EXCEPTION 'No available team seats' USING ERRCODE = 'P0228';
    END IF;
  ELSIF occupied > capacity THEN
    RAISE EXCEPTION 'No available team seats' USING ERRCODE = 'P0228';
  END IF;
  RETURN NEW;
END $$;
COMMIT;
