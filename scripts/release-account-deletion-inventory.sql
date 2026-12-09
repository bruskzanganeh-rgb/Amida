BEGIN;
INSERT INTO auth.users(id,email) VALUES('a1380000-0000-4000-8000-000000000001','freeze@example.invalid'),('a1380000-0000-4000-8000-000000000002','other-freeze@example.invalid');
INSERT INTO companies(id,company_name) VALUES('c1380000-0000-4000-8000-000000000001','Freeze test');
INSERT INTO company_members(company_id,user_id,role) VALUES('c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001','owner');
INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed)
VALUES('a1380000-0000-4000-8000-000000000001','Freeze','','','freeze@example.invalid','','','SEK',true),('a1380000-0000-4000-8000-000000000002','Other','','','other-freeze@example.invalid','','','SEK',true);

INSERT INTO clients(id,name,company_id,user_id) VALUES('c1390000-0000-4000-8000-000000000001','Inventory client','c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001');
INSERT INTO gig_types(id,name,vat_rate,company_id,user_id) VALUES('b1390000-0000-4000-8000-000000000001','Inventory type',0,'c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001');
INSERT INTO gigs(id,gig_type_id,date,fee,company_id,user_id) VALUES('a1390000-0000-4000-8000-000000000001','b1390000-0000-4000-8000-000000000001','2099-12-10',100,'c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001');
INSERT INTO gig_attachments(gig_id,file_name,file_path,company_id,user_id) VALUES('a1390000-0000-4000-8000-000000000001','score.pdf','gig/score.pdf','c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001');
INSERT INTO invoices(client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,company_id,user_id,original_pdf_url,pdf_url)
VALUES('c1390000-0000-4000-8000-000000000001',99139,'2026-12-04','2027-01-04',100,0,0,100,'c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001','invoices/original.pdf','invoices/sent.pdf');
INSERT INTO expenses(date,supplier,amount,user_id,attachment_url,file_url) VALUES('2026-12-04','Receipt',10,'a1380000-0000-4000-8000-000000000001','receipts/shared.pdf','receipts/legacy.pdf'),('2026-12-04','Other receipt',10,'a1380000-0000-4000-8000-000000000002','receipts/shared.pdf',NULL);
INSERT INTO expenses(date,supplier,amount,user_id,attachment_url) SELECT '2026-12-04','Many receipts',10,'a1380000-0000-4000-8000-000000000001', 'receipts/page-'||n||'.pdf' FROM generate_series(1,1001)n;
INSERT INTO company_documents(company_id,user_id,file_name,file_path) VALUES('c1380000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001','document.pdf','documents/document.pdf');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE token uuid; inventory jsonb; BEGIN
 token:=(claim_account_deletion('a1380000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 PERFORM freeze_account_deletion('a1380000-0000-4000-8000-000000000001',token);
 inventory:=account_deletion_file_references('a1380000-0000-4000-8000-000000000001',token);
 IF jsonb_array_length(inventory->'candidates')<>1007 THEN RAISE EXCEPTION 'Missing file references / page truncation'; END IF;
 IF NOT (inventory->'retained' @> '[{"bucket":"expenses","value":"receipts/shared.pdf"}]'::jsonb) THEN RAISE EXCEPTION 'Retained reference missing'; END IF;
 IF NOT (inventory->'candidates' @> '[{"bucket":"expenses","value":"invoices/original.pdf"},{"bucket":"expenses","value":"invoices/sent.pdf"},{"bucket":"expenses","value":"receipts/legacy.pdf"}]'::jsonb) THEN RAISE EXCEPTION 'Invoice/legacy references missing'; END IF;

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
