BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1890000-0000-4000-8000-000000000001','billing-snapshot@example.invalid');
INSERT INTO subscriptions(user_id,plan,status,stripe_customer_id,stripe_subscription_id,payment_provider)
VALUES('a1890000-0000-4000-8000-000000000001','pro','active','cus_snapshot_test','sub_snapshot_test','stripe');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE token uuid; original jsonb; BEGIN
 token:=(claim_account_deletion('a1890000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 BEGIN PERFORM account_deletion_billing('a1890000-0000-4000-8000-000000000001',token); RAISE EXCEPTION 'Unfrozen read accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM freeze_account_deletion('a1890000-0000-4000-8000-000000000001',token);
 original:=account_deletion_billing('a1890000-0000-4000-8000-000000000001',token);
 IF original->>'customerId'<>'cus_snapshot_test' OR original->>'subscriptionId'<>'sub_snapshot_test' THEN RAISE EXCEPTION 'Wrong captured identity'; END IF;
 PERFORM set_config('amida.deletion_lease',token::text,true);
 DELETE FROM subscriptions WHERE user_id='a1890000-0000-4000-8000-000000000001';
 UPDATE account_deletion_progress SET step=3 WHERE user_id='a1890000-0000-4000-8000-000000000001';
 IF account_deletion_billing('a1890000-0000-4000-8000-000000000001',token) IS DISTINCT FROM original THEN RAISE EXCEPTION 'Identity lost after purge'; END IF;
 BEGIN PERFORM account_deletion_billing('a1890000-0000-4000-8000-000000000001',gen_random_uuid()); RAISE EXCEPTION 'Wrong lease accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN PERFORM account_deletion_billing('a1890000-0000-4000-8000-000000000001',token); RAISE EXCEPTION 'Client read accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 UPDATE account_deletion_progress SET step=4 WHERE user_id='a1890000-0000-4000-8000-000000000001';
 IF EXISTS(SELECT 1 FROM account_deletion_progress WHERE user_id='a1890000-0000-4000-8000-000000000001' AND billing IS NOT NULL) THEN RAISE EXCEPTION 'Identity retained after completion'; END IF;
END $$;
ROLLBACK;
