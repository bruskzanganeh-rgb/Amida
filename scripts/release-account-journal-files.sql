BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1470000-0000-4000-8000-000000000001','journal-files@example.invalid'),('a1470000-0000-4000-8000-000000000002','retained-journal-files@example.invalid');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE op uuid; retained uuid; token uuid; refs jsonb; BEGIN
 op:=begin_account_external_operation('a1470000-0000-4000-8000-000000000001','storage');
 PERFORM record_account_external_file('a1470000-0000-4000-8000-000000000001',op,NULL,'expenses','receipts/journal-only.pdf');
 BEGIN
  PERFORM record_account_external_file('a1470000-0000-4000-8000-000000000002',op,NULL,'expenses','receipts/stolen.pdf');
  RAISE EXCEPTION 'Wrong user changed journal';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
  PERFORM record_account_external_file('a1470000-0000-4000-8000-000000000001',op,NULL,'expenses','receipts/overwrite.pdf');
  RAISE EXCEPTION 'Reference overwritten';
 EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM finish_account_external_operation('a1470000-0000-4000-8000-000000000001',op,true);
 retained:=begin_account_external_operation('a1470000-0000-4000-8000-000000000002','storage');
 PERFORM record_account_external_file('a1470000-0000-4000-8000-000000000002',retained,NULL,'expenses','receipts/journal-only.pdf');
 token:=(claim_account_deletion('a1470000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 PERFORM freeze_account_deletion('a1470000-0000-4000-8000-000000000001',token);
 refs:=account_deletion_file_references('a1470000-0000-4000-8000-000000000001',token);
 IF NOT (refs->'candidates' @> '[{"bucket":"expenses","value":"receipts/journal-only.pdf"}]'::jsonb) THEN RAISE EXCEPTION 'Journal-only upload missing'; END IF;
 IF NOT (refs->'retained' @> '[{"bucket":"expenses","value":"receipts/journal-only.pdf"}]'::jsonb) THEN RAISE EXCEPTION 'Other account upload unprotected'; END IF;
END $$;
ROLLBACK;
