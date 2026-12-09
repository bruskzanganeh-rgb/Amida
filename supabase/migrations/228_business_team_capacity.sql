BEGIN;
LOCK TABLE public.company_members, public.company_invitations IN SHARE ROW EXCLUSIVE MODE;

-- Only the billing backend can grant ten seats. Preserve larger existing teams.
CREATE TABLE public.company_seat_entitlements (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  legacy_seats integer NOT NULL DEFAULT 2 CHECK (legacy_seats >= 2),
  paid_max_contract text,
  paid_max_price text,
  paid_max_until timestamptz
);
ALTER TABLE public.company_seat_entitlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.company_seat_entitlements FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.company_seat_entitlements TO service_role;
INSERT INTO public.company_seat_entitlements(company_id, legacy_seats)
SELECT company_id, count(*) FROM public.company_members
WHERE removed_at IS NULL GROUP BY company_id HAVING count(*) > 2;

-- Record a settled Max invoice separately from the current subscription snapshot.
-- Either webhook can arrive first. Both must match before capacity increases.
CREATE FUNCTION public.record_paid_max_period(p_contract text, p_customer text, p_price text, p_end timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE cid uuid;
BEGIN
  IF p_end IS NULL OR p_end <= now() THEN RETURN false; END IF;
  SELECT s.company_id INTO cid FROM public.subscriptions s
    JOIN public.company_members m ON m.company_id = s.company_id AND m.user_id = s.user_id
    WHERE s.stripe_subscription_id = p_contract AND s.stripe_customer_id = p_customer
      AND m.role = 'owner' AND m.removed_at IS NULL FOR UPDATE OF s;
  IF cid IS NULL THEN RETURN false; END IF;
  INSERT INTO public.company_seat_entitlements AS e(company_id,paid_max_contract,paid_max_price,paid_max_until)
    VALUES(cid,p_contract,p_price,p_end)
    ON CONFLICT(company_id) DO UPDATE SET paid_max_contract = p_contract, paid_max_price = p_price,
      paid_max_until = CASE WHEN e.paid_max_contract = p_contract AND e.paid_max_price = p_price
        THEN greatest(e.paid_max_until,p_end) ELSE p_end END;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_paid_max_period(text,text,text,timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_paid_max_period(text,text,text,timestamptz) TO service_role;

CREATE FUNCTION public.enforce_company_capacity() RETURNS trigger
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
      AND s.stripe_price_id = paid_max_price AND s.plan = 'team' AND s.status = 'active'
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
REVOKE ALL ON FUNCTION public.enforce_company_capacity() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER check_invitation_capacity BEFORE INSERT ON public.company_invitations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_company_capacity();
CREATE TRIGGER check_join_capacity AFTER INSERT OR UPDATE OF removed_at, company_id ON public.company_members
  FOR EACH ROW EXECUTE FUNCTION public.enforce_company_capacity();
COMMIT;
