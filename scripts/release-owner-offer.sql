-- Disposable fixture. All changes, including the identities, are rolled back.
\set ON_ERROR_STOP on
BEGIN;
DO $$
DECLARE
  owner_id uuid:=gen_random_uuid(); member_id uuid:=gen_random_uuid(); cid uuid:=gen_random_uuid();
  offer_id uuid; active_owner uuid; renewal timestamptz:=now()+interval '30 days';
BEGIN
  INSERT INTO auth.users(id,email) VALUES(owner_id,owner_id||'@example.invalid'),(member_id,member_id||'@example.invalid');
  INSERT INTO public.companies(id,company_name) VALUES(cid,'Handover rehearsal');
  INSERT INTO public.company_members(company_id,user_id,role) VALUES(cid,owner_id,'owner'),(cid,member_id,'member');
  INSERT INTO public.subscriptions(company_id,user_id,plan,status,stripe_subscription_id,stripe_price_id,current_period_end)
    VALUES(cid,owner_id,'team','active','sub_fixture','price_fixture',renewal);
  PERFORM set_config('request.jwt.claim.sub',owner_id::text,true);
  offer_id:=public.nominate_business_owner(cid,member_id);
  IF public.nominate_business_owner(cid,member_id)<>offer_id THEN RAISE EXCEPTION 'Duplicate offer'; END IF;
  PERFORM set_config('request.jwt.claim.sub',member_id::text,true);
  PERFORM public.respond_business_owner_offer(offer_id,true);
  IF NOT EXISTS(SELECT FROM public.business_owner_offers o WHERE o.id=offer_id AND o.accepted_at IS NOT NULL AND o.renewal_at=renewal)
    THEN RAISE EXCEPTION 'Consent not recorded'; END IF;
  SELECT user_id INTO STRICT active_owner FROM public.company_members WHERE company_id=cid AND role='owner' AND removed_at IS NULL;
  IF active_owner<>owner_id THEN RAISE EXCEPTION 'Premature transfer'; END IF;
  PERFORM public.respond_business_owner_offer(offer_id,false);
  IF EXISTS(SELECT FROM public.business_owner_offers WHERE id=offer_id) THEN RAISE EXCEPTION 'Withdrawal failed'; END IF;
END $$;
ROLLBACK;
