-- Disposable Docker rehearsal with two existing members.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  payer uuid:=gen_random_uuid(); successor uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
  offer uuid; renewal timestamptz:=now()+interval '20 days';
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
  PERFORM set_config('request.jwt.claim.sub',payer::text,true);
  offer:=public.nominate_business_owner(cid,successor);
  PERFORM set_config('request.jwt.claim.sub',successor::text,true);
  PERFORM public.respond_business_owner_offer(offer,true);
  UPDATE public.business_owner_offers SET payment_confirmed_at=now(),payment_customer_id='customer_new',
    payment_method_id='method_test',setup_intent_id='intent_test' WHERE id=offer;
  PERFORM public.commit_business_handover(offer,'contract_new','intent_test',false);
  PERFORM public.commit_business_handover(offer,'contract_new','intent_test',true);
  IF NOT EXISTS(SELECT FROM public.company_seat_entitlements WHERE company_id=cid AND
    paid_max_contract='contract_new' AND paid_max_until=renewal) THEN RAISE EXCEPTION 'Lost paid term'; END IF;
  INSERT INTO public.company_invitations(company_id,invited_by) SELECT cid,successor FROM generate_series(1,8);
  BEGIN
    INSERT INTO public.company_invitations(company_id,invited_by) VALUES(cid,successor);
    RAISE EXCEPTION 'Allowed seat eleven';
  EXCEPTION WHEN SQLSTATE 'P0228' THEN NULL;
  END;
  DELETE FROM public.company_invitations WHERE company_id=cid;
  UPDATE public.company_seat_entitlements SET paid_max_until=now() WHERE company_id=cid;
  BEGIN
    INSERT INTO public.company_invitations(company_id,invited_by) VALUES(cid,successor);
    RAISE EXCEPTION 'Allowed expired capacity';
  EXCEPTION WHEN SQLSTATE 'P0228' THEN NULL;
  END;
  IF NOT public.record_paid_max_period('contract_new','customer_new','price_max',renewal+interval '1 month') THEN
    RAISE EXCEPTION 'Missing successor paid period';
  END IF;
  UPDATE public.subscriptions SET status='active' WHERE user_id=successor;
  INSERT INTO public.company_invitations(company_id,invited_by) SELECT cid,successor FROM generate_series(1,8);
END $$;
ROLLBACK;
