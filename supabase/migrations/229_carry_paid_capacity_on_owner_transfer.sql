BEGIN;
CREATE OR REPLACE FUNCTION public.commit_business_handover(p_offer uuid,p_contract text,p_confirmed_intent text,p_finish boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o public.business_owner_offers; src public.subscriptions; dst public.subscriptions; k text;
BEGIN
 SELECT * INTO o FROM public.business_owner_offers WHERE id=p_offer;
 IF NOT FOUND THEN RETURN false; END IF;
 FOR k IN SELECT value FROM unnest(ARRAY['company:'||o.company_id::text,'user:'||o.owner_id::text,'user:'||o.successor_id::text]) value ORDER BY value LOOP
   PERFORM pg_advisory_xact_lock(hashtextextended(k,138));
 END LOOP;
 SELECT * INTO o FROM public.business_owner_offers WHERE id=p_offer FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF coalesce(p_contract,'')='' OR o.setup_intent_id IS DISTINCT FROM p_confirmed_intent OR o.setup_intent_id IS NULL
 OR o.accepted_at IS NULL OR o.payment_confirmed_at IS NULL OR o.payment_customer_id IS NULL OR o.payment_method_id IS NULL
 OR (o.prepared_subscription IS NOT NULL AND o.prepared_subscription<>p_contract)
 THEN RAISE EXCEPTION 'Unconfirmed payment handover'; END IF;
 PERFORM 1 FROM public.company_members WHERE company_id=o.company_id AND user_id IN (o.owner_id,o.successor_id) ORDER BY user_id FOR UPDATE;
 SELECT * INTO STRICT src FROM public.subscriptions WHERE user_id=o.owner_id FOR UPDATE;
 SELECT * INTO STRICT dst FROM public.subscriptions WHERE user_id=o.successor_id FOR UPDATE;
 IF NOT EXISTS(SELECT FROM public.company_members WHERE company_id=o.company_id AND user_id=o.owner_id AND role='owner' AND removed_at IS NULL)
 OR NOT EXISTS(SELECT FROM public.company_members WHERE company_id=o.company_id AND user_id=o.successor_id AND role='member' AND removed_at IS NULL)
 OR EXISTS(SELECT FROM public.account_deletion_progress WHERE user_id IN (o.owner_id,o.successor_id))
 OR dst.payment_provider='apple' OR dst.stripe_subscription_id IS NOT NULL OR dst.admin_override IS TRUE
 OR (dst.stripe_customer_id IS NOT NULL AND dst.stripe_customer_id<>o.payment_customer_id)
 OR src.stripe_customer_id IS NULL OR src.stripe_customer_id=o.payment_customer_id OR src.company_id IS DISTINCT FROM o.company_id
 THEN RAISE EXCEPTION 'Team or billing changed'; END IF;
 IF o.prepared_subscription IS NULL THEN
   IF p_finish IS DISTINCT FROM false OR src.stripe_subscription_id IS DISTINCT FROM o.source_subscription
   OR src.stripe_price_id IS DISTINCT FROM o.price_id OR src.current_period_end IS DISTINCT FROM o.renewal_at
   OR src.plan<>'team' OR src.status<>'active' OR src.cancel_at_period_end IS TRUE OR src.pending_plan IS NOT NULL
   OR o.renewal_at<=now() THEN RAISE EXCEPTION 'Original billing terms changed'; END IF;
   UPDATE public.business_owner_offers SET prepared_subscription=p_contract WHERE id=o.id;
   RETURN true;
 END IF;
 IF p_finish IS NOT TRUE THEN RETURN true; END IF;
 IF src.stripe_subscription_id IS DISTINCT FROM o.source_subscription AND NOT (src.stripe_subscription_id IS NULL AND src.status='canceled') THEN
   RAISE EXCEPTION 'Original contract changed';
 END IF;
 PERFORM set_config('amida.finishing_offer',o.id::text,true);
 UPDATE public.company_members SET role='member' WHERE company_id=o.company_id AND user_id=o.owner_id;
 UPDATE public.company_members SET role='owner' WHERE company_id=o.company_id AND user_id=o.successor_id;
 UPDATE public.subscriptions SET plan='free',status='canceled',stripe_subscription_id=NULL,stripe_price_id=NULL,
   cancel_at_period_end=false,pending_plan=NULL,admin_override=false WHERE user_id=o.owner_id;
 UPDATE public.subscriptions SET company_id=o.company_id,plan='team',status='trialing',payment_provider='stripe',
   stripe_customer_id=o.payment_customer_id,stripe_subscription_id=p_contract,stripe_price_id=o.price_id,
   current_period_start=o.payment_confirmed_at,current_period_end=o.renewal_at,cancel_at_period_end=false,pending_plan=NULL
   WHERE user_id=o.successor_id;
 -- Keep exactly the remaining paid period when the successor takes over.
 UPDATE public.company_seat_entitlements
   SET paid_max_contract=p_contract, paid_max_until=least(paid_max_until,o.renewal_at)
   WHERE company_id=o.company_id AND paid_max_contract=o.source_subscription
     AND paid_max_price=o.price_id AND paid_max_until>now();
 DELETE FROM public.business_owner_offers WHERE id=o.id;
 RETURN true;
END $$;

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
      AND s.stripe_price_id = paid_max_price AND s.plan = 'team' AND s.status IN ('active','trialing')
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
