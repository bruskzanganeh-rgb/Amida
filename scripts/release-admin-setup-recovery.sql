BEGIN;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
('a1350000-0000-4000-8000-000000000001','recovery-admin@example.invalid','{}');
INSERT INTO admin_users(user_id) VALUES('a1350000-0000-4000-8000-000000000001');
SET LOCAL ROLE service_role;
SELECT register_admin_setup_request('b1350000-0000-4000-8000-000000000001','a1350000-0000-4000-8000-000000000001','recovery-user@example.invalid','Recovery',NULL,'create');
SELECT register_admin_setup_request('b1350000-0000-4000-8000-000000000001','a1350000-0000-4000-8000-000000000001','recovery-user@example.invalid','Recovery',NULL,'create');
RESET ROLE;
INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES('a1350000-0000-4000-8000-000000000002','recovery-user@example.invalid','{"amida_admin_request_id":"b1350000-0000-4000-8000-000000000001"}');
SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF (SELECT count(*) FROM admin_setup_recovery('a1350000-0000-4000-8000-000000000001'))<>1 THEN RAISE EXCEPTION 'Missing pending request'; END IF;
 BEGIN
  PERFORM register_admin_setup_request('b1350000-0000-4000-8000-000000000001','a1350000-0000-4000-8000-000000000001','recovery-user@example.invalid','Changed',NULL,'create');
  RAISE EXCEPTION 'Changed retry accepted';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
  PERFORM admin_setup_recovery('a1350000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'Non-admin accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
SELECT complete_admin_user_setup('a1350000-0000-4000-8000-000000000001','a1350000-0000-4000-8000-000000000002','recovery-user@example.invalid','Recovery');
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM admin_setup_recovery('a1350000-0000-4000-8000-000000000001')) THEN RAISE EXCEPTION 'Completed request still pending'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM admin_setup_recovery('a1350000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'Client recovery access accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
