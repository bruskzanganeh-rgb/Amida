BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1380000-0000-4000-8000-000000000001','freeze@example.invalid'),('a1380000-0000-4000-8000-000000000002','other-freeze@example.invalid');
INSERT INTO companies(id,company_name) VALUES('c1380000-0000-4000-8000-000000000001','Freeze test');
INSERT INTO company_members(company_id,user_id,role) VALUES('c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001','owner');
INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
VALUES('a1380000-0000-4000-8000-000000000001','Freeze','','','freeze@example.invalid','','','SEK',true),('a1380000-0000-4000-8000-000000000002','Other','','','other-freeze@example.invalid','','','SEK',true);
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE token uuid; BEGIN
 token:=(claim_account_deletion('a1380000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 PERFORM freeze_account_deletion('a1380000-0000-4000-8000-000000000001',token);
 BEGIN
  UPDATE company_settings SET company_name='Blocked' WHERE user_id='a1380000-0000-4000-8000-000000000001';
  RAISE EXCEPTION 'Frozen update accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  INSERT INTO company_members(company_id,user_id,role) VALUES('c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000002','member');
  RAISE EXCEPTION 'New company member accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 BEGIN
  DELETE FROM company_settings WHERE user_id='a1380000-0000-4000-8000-000000000001';
  RAISE EXCEPTION 'Unleased deletion accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 UPDATE company_settings SET company_name='Other still writable' WHERE user_id='a1380000-0000-4000-8000-000000000002';
 PERFORM set_config('amida.deletion_lease',token::text,true);
 UPDATE company_settings SET company_name='Lease cleanup allowed' WHERE user_id='a1380000-0000-4000-8000-000000000001';
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN
  UPDATE company_settings SET company_name='Client bypass' WHERE user_id='a1380000-0000-4000-8000-000000000001';
  RAISE EXCEPTION 'Client bypass accepted';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
END $$;
ROLLBACK;
