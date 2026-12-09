BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1870000-0000-4000-8000-000000000001','receipt-test@example.invalid');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
SELECT issue_account_deletion_receipt('a1870000-0000-4000-8000-000000000001',repeat('c',64));
INSERT INTO account_deletion_progress(user_id,step,files,frozen_at,purged_at) VALUES('a1870000-0000-4000-8000-000000000001',3,'[]',now(),now());
DO $$ BEGIN
 IF (check_account_deletion_receipt(repeat('c',64))->>'completed')::boolean THEN RAISE EXCEPTION 'Confirmed with auth still present'; END IF;
END $$;
DELETE FROM auth.users WHERE id='a1870000-0000-4000-8000-000000000001';
UPDATE account_deletion_progress SET purged_at=NULL WHERE user_id='a1870000-0000-4000-8000-000000000001';
DO $$ BEGIN
 IF (check_account_deletion_receipt(repeat('c',64))->>'completed')::boolean THEN RAISE EXCEPTION 'Confirmed without purge proof'; END IF;
END $$;
UPDATE account_deletion_progress SET purged_at=now() WHERE user_id='a1870000-0000-4000-8000-000000000001';
DO $$ BEGIN
 IF NOT (check_account_deletion_receipt(repeat('c',64))->>'completed')::boolean THEN RAISE EXCEPTION 'Did not finalize purged absent account'; END IF;
 IF NOT (check_account_deletion_receipt(repeat('c',64))->>'completed')::boolean THEN RAISE EXCEPTION 'Repeat confirmation failed'; END IF;
 BEGIN PERFORM check_account_deletion_receipt(repeat('d',64)); RAISE EXCEPTION 'Wrong token accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
UPDATE account_deletion_receipts SET expires_at=now()-interval '1 second' WHERE user_id='a1870000-0000-4000-8000-000000000001';
DO $$ BEGIN
 BEGIN PERFORM check_account_deletion_receipt(repeat('c',64)); RAISE EXCEPTION 'Expired token accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN PERFORM check_account_deletion_receipt(repeat('c',64)); RAISE EXCEPTION 'Browser RPC accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
