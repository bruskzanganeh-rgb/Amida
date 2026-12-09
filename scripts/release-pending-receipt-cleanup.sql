BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1540000-0000-4000-8000-000000000001','cleanup-owner@example.invalid'),('a1540000-0000-4000-8000-000000000002','cleanup-other@example.invalid'),('a1540000-0000-4000-8000-000000000003','cleanup-removed@example.invalid');
INSERT INTO companies(id,company_name) VALUES('c1540000-0000-4000-8000-000000000001','Cleanup scope'),('c1540000-0000-4000-8000-000000000002','Other scope');
INSERT INTO company_members(company_id,user_id,role,removed_at) VALUES('c1540000-0000-4000-8000-000000000001','a1540000-0000-4000-8000-000000000001','owner',NULL),('c1540000-0000-4000-8000-000000000002','a1540000-0000-4000-8000-000000000002','owner',NULL),('c1540000-0000-4000-8000-000000000001','a1540000-0000-4000-8000-000000000003','member',now());
INSERT INTO receipt_file_retirements(expense_id,user_id,company_id,old_url) SELECT gen_random_uuid(),'a1540000-0000-4000-8000-000000000001','c1540000-0000-4000-8000-000000000001','receipts/batch-'||n||'.pdf' FROM generate_series(1,10)n;
INSERT INTO receipt_file_retirements(expense_id,user_id,company_id,old_url) VALUES(gen_random_uuid(),'a1540000-0000-4000-8000-000000000002','c1540000-0000-4000-8000-000000000002','receipts/foreign.pdf');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE first_batch jsonb; second_batch jsonb; BEGIN
 first_batch:=pending_receipt_retirements('a1540000-0000-4000-8000-000000000001');
 second_batch:=pending_receipt_retirements('a1540000-0000-4000-8000-000000000001');
 IF jsonb_array_length(first_batch)<>5 OR jsonb_array_length(second_batch)<>5 THEN RAISE EXCEPTION 'Batch bound/rotation failed'; END IF;
 IF first_batch @> '["receipts/foreign.pdf"]'::jsonb OR second_batch @> '["receipts/foreign.pdf"]'::jsonb THEN RAISE EXCEPTION 'Foreign scope leaked'; END IF;
 IF pending_receipt_retirements('a1540000-0000-4000-8000-000000000001')<>'[]'::jsonb THEN RAISE EXCEPTION 'Backoff failed'; END IF;
 IF pending_receipt_retirements('a1540000-0000-4000-8000-000000000003')<>'[]'::jsonb THEN RAISE EXCEPTION 'Removed member accessed company cleanup'; END IF;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN
  PERFORM pending_receipt_retirements('a1540000-0000-4000-8000-000000000002');RAISE EXCEPTION 'Client requested cleanup';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
