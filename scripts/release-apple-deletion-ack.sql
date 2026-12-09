BEGIN;
INSERT INTO auth.users(id,email) VALUES('a2030000-0000-4000-8000-000000000001','apple-deletion@example.invalid');
INSERT INTO subscriptions(user_id,plan,status,apple_transaction_id,payment_provider)
VALUES('a2030000-0000-4000-8000-000000000001','pro','active','203001','apple');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE uid uuid:='a2030000-0000-4000-8000-000000000001'; token uuid; original jsonb; confirmed jsonb; BEGIN
 token:=(claim_account_deletion(uid)->>'lease_token')::uuid;
 BEGIN PERFORM acknowledge_apple_account_deletion(uid,token,true); RAISE EXCEPTION 'Unfrozen accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 PERFORM freeze_account_deletion(uid,token);
 original:=account_deletion_billing(uid,token);
 BEGIN PERFORM acknowledge_apple_account_deletion(uid,token,false); RAISE EXCEPTION 'Unconfirmed accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM acknowledge_apple_account_deletion(uid,gen_random_uuid(),true); RAISE EXCEPTION 'Wrong lease accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 UPDATE account_deletion_progress SET billing=original||'{"subscriptionId":"sub_mixed"}'::jsonb WHERE user_id=uid;
 BEGIN PERFORM acknowledge_apple_account_deletion(uid,token,true); RAISE EXCEPTION 'Mixed identity accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 UPDATE account_deletion_progress SET billing=original WHERE user_id=uid;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN PERFORM acknowledge_apple_account_deletion(uid,token,true); RAISE EXCEPTION 'Browser accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 confirmed:=acknowledge_apple_account_deletion(uid,token,true);
 IF confirmed->>'appleBillingAcknowledged'<>'true' THEN RAISE EXCEPTION 'Confirmation missing'; END IF;
 UPDATE account_deletion_progress SET step=2 WHERE user_id=uid;
 IF acknowledge_apple_account_deletion(uid,token,false) IS DISTINCT FROM confirmed THEN RAISE EXCEPTION 'Retry lost confirmation'; END IF;
 IF account_deletion_billing(uid,token) IS DISTINCT FROM confirmed THEN RAISE EXCEPTION 'Snapshot lost confirmation'; END IF;
 UPDATE account_deletion_progress SET step=4 WHERE user_id=uid;
 IF EXISTS(SELECT 1 FROM account_deletion_progress WHERE user_id=uid AND billing IS NOT NULL) THEN RAISE EXCEPTION 'Confirmation retained after completion'; END IF;
END $$;
ROLLBACK;
