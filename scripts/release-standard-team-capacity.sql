-- Disposable Docker rehearsal with two existing members.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  payer uuid:=gen_random_uuid(); successor uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
  extra uuid:=gen_random_uuid(); renewal timestamptz:=now()+interval '20 days';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(payer,payer||'@example.invalid'),(successor,successor||'@example.invalid');
  INSERT INTO public.companies(id,company_name) VALUES(cid,'Max handover rehearsal');
  INSERT INTO public.company_members(company_id,user_id,role) VALUES(cid,payer,'owner'),(cid,successor,'member');
  INSERT INTO public.subscriptions(company_id,user_id,plan,status,stripe_customer_id,stripe_subscription_id,stripe_price_id,current_period_end)
    VALUES(cid,payer,'team','active','customer_payer','contract_source','price_max',renewal),
          (cid,successor,'free','active','customer_new',null,null,null);
  IF NOT public.record_paid_max_period('contract_source','customer_payer','price_max',renewal) THEN
    RAISE EXCEPTION 'Missing initial paid period';
  END IF;
  INSERT INTO public.company_invitations(company_id,invited_by) VALUES(cid,payer);
  IF public.reserve_standard_team_capacity(payer,'contract_source','price_max') THEN
    RAISE EXCEPTION 'Outstanding invitation did not reserve a place';
  END IF;
  DELETE FROM public.company_invitations WHERE company_id=cid;
  INSERT INTO auth.users(id,email) VALUES(extra,extra||'@example.invalid');
  INSERT INTO public.company_members(company_id,user_id,role) VALUES(cid,extra,'member');
  IF public.reserve_standard_team_capacity(payer,'contract_source','price_max') THEN
    RAISE EXCEPTION 'Three active members permitted on new Standard team';
  END IF;
  IF (SELECT count(*) FROM public.company_members WHERE company_id=cid AND removed_at IS NULL)<>3 THEN
    RAISE EXCEPTION 'Unexpected membership change';
  END IF;
  UPDATE public.company_seat_entitlements SET legacy_seats=3 WHERE company_id=cid;
  IF NOT public.reserve_standard_team_capacity(payer,'contract_source','price_max') THEN
    RAISE EXCEPTION 'Grandfathered team lost its places';
  END IF;
  UPDATE public.subscriptions SET pending_plan=NULL WHERE user_id=payer;
  UPDATE public.company_seat_entitlements SET legacy_seats=2 WHERE company_id=cid;
  UPDATE public.company_members SET removed_at=now() WHERE company_id=cid AND user_id=extra;
  IF NOT public.reserve_standard_team_capacity(payer,'contract_source','price_max') THEN
    RAISE EXCEPTION 'Owner could not reserve after releasing seat';
  END IF;
  BEGIN
    INSERT INTO public.company_invitations(company_id,invited_by) VALUES(cid,payer);
    RAISE EXCEPTION 'Reserved Standard limit was exceeded';
  EXCEPTION WHEN SQLSTATE 'P0228' THEN NULL;
  END;
  UPDATE public.subscriptions SET pending_plan=NULL WHERE user_id=payer;
  INSERT INTO public.company_invitations(company_id,invited_by) VALUES(cid,payer);
END $$;
ROLLBACK;
