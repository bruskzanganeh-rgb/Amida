BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1430000-0000-4000-8000-000000000001','external-operation@example.invalid');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE operation_id uuid; token uuid; BEGIN
 operation_id:=begin_account_external_operation('a1430000-0000-4000-8000-000000000001','storage');
 token:=(claim_account_deletion('a1430000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 BEGIN
  PERFORM freeze_account_deletion('a1430000-0000-4000-8000-000000000001',token);
  RAISE EXCEPTION 'Active operation did not block freeze';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 PERFORM finish_account_external_operation('a1430000-0000-4000-8000-000000000001',operation_id,false);
 BEGIN
  PERFORM freeze_account_deletion('a1430000-0000-4000-8000-000000000001',token);
  RAISE EXCEPTION 'Uncertain operation did not block freeze';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 PERFORM finish_account_external_operation('a1430000-0000-4000-8000-000000000001',operation_id,true);
 PERFORM freeze_account_deletion('a1430000-0000-4000-8000-000000000001',token);
 BEGIN
  PERFORM begin_account_external_operation('a1430000-0000-4000-8000-000000000001','billing');
  RAISE EXCEPTION 'Frozen account started external action';
 EXCEPTION WHEN object_not_in_prerequisite_state THEN NULL; END;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN
  PERFORM finish_account_external_operation('a1430000-0000-4000-8000-000000000001',operation_id,true);
  RAISE EXCEPTION 'Client confirmed external action';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
