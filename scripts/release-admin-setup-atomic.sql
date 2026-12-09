BEGIN;
INSERT INTO auth.users(id,email) VALUES
 ('a1330000-0000-4000-8000-000000000001','admin@example.invalid'),
 ('a1330000-0000-4000-8000-000000000002','owner@example.invalid'),
 ('a1330000-0000-4000-8000-000000000003','member@example.invalid'),
 ('a1330000-0000-4000-8000-000000000004','solo@example.invalid'),
 ('a1330000-0000-4000-8000-000000000005','failure@example.invalid');
INSERT INTO admin_users(user_id) VALUES('a1330000-0000-4000-8000-000000000001');
INSERT INTO companies(id,company_name) VALUES('c1330000-0000-4000-8000-000000000001','Atomic company');
INSERT INTO company_members(company_id,user_id,role) VALUES('c1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000002','owner');
INSERT INTO subscriptions(user_id,company_id,plan,status) VALUES('a1330000-0000-4000-8000-000000000002','c1330000-0000-4000-8000-000000000001','team','active');
CREATE FUNCTION public.release_admin_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.user_id='a1330000-0000-4000-8000-000000000005' THEN RAISE EXCEPTION 'Controlled subscription failure' USING ERRCODE='P0004'; END IF;
 RETURN NEW; END $$;
CREATE TRIGGER release_admin_failure BEFORE INSERT ON subscriptions FOR EACH ROW EXECUTE FUNCTION release_admin_failure();
SET LOCAL ROLE service_role;
SELECT complete_admin_user_setup('a1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000003','member@example.invalid','','a1330000-0000-4000-8000-000000000002');
SELECT complete_admin_user_setup('a1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000003','member@example.invalid','','a1330000-0000-4000-8000-000000000002');
SELECT complete_admin_user_setup('a1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000004','solo@example.invalid','Solo company');
DO $$ BEGIN
 BEGIN
  PERFORM complete_admin_user_setup('a1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000005','failure@example.invalid','','a1330000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'Expected rollback';
 EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 BEGIN
  PERFORM complete_admin_user_setup('a1330000-0000-4000-8000-000000000002','a1330000-0000-4000-8000-000000000005','failure@example.invalid','');
  RAISE EXCEPTION 'Expected administrator denial';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM complete_admin_user_setup('a1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000003','member@example.invalid','Changed','a1330000-0000-4000-8000-000000000002');
  RAISE EXCEPTION 'Expected changed retry rejection';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM company_settings WHERE user_id='a1330000-0000-4000-8000-000000000003')<>1 THEN RAISE EXCEPTION 'Settings duplicated'; END IF;
 IF (SELECT plan FROM subscriptions WHERE user_id='a1330000-0000-4000-8000-000000000003')<>'team' THEN RAISE EXCEPTION 'Owner plan not retained'; END IF;
 IF (SELECT role FROM company_members WHERE user_id='a1330000-0000-4000-8000-000000000003')<>'member' THEN RAISE EXCEPTION 'Member missing'; END IF;
 IF (SELECT plan FROM subscriptions WHERE user_id='a1330000-0000-4000-8000-000000000004')<>'free' THEN RAISE EXCEPTION 'Standalone free missing'; END IF;
 IF EXISTS(SELECT 1 FROM company_settings WHERE user_id='a1330000-0000-4000-8000-000000000005') OR EXISTS(SELECT 1 FROM company_members WHERE user_id='a1330000-0000-4000-8000-000000000005') OR EXISTS(SELECT 1 FROM admin_user_setup_completions WHERE user_id='a1330000-0000-4000-8000-000000000005') THEN RAISE EXCEPTION 'Failed setup partly persisted'; END IF;
END $$;
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
  PERFORM complete_admin_user_setup('a1330000-0000-4000-8000-000000000001','a1330000-0000-4000-8000-000000000005','failure@example.invalid','');
  RAISE EXCEPTION 'Client executed privileged RPC';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
