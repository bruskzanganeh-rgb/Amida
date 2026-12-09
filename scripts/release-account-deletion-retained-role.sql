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


INSERT INTO gig_types(id,name,vat_rate,user_id) VALUES('b1420000-0000-4000-8000-000000000001','Retained type',0,'a1380000-0000-4000-8000-000000000002');
INSERT INTO positions(id,name,user_id) VALUES('b1420000-0000-4000-8000-000000000002','Role used elsewhere','a1380000-0000-4000-8000-000000000001');
INSERT INTO gigs(id,gig_type_id,position_id,date,fee,user_id) VALUES('a1400000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000001','b1420000-0000-4000-8000-000000000002','2099-12-10',200,'a1380000-0000-4000-8000-000000000002');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE token uuid; BEGIN
 token:=(claim_account_deletion('a1380000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 PERFORM freeze_account_deletion('a1380000-0000-4000-8000-000000000001',token);
 PERFORM account_deletion_files('a1380000-0000-4000-8000-000000000001',token,'[]'::jsonb);
 PERFORM advance_account_deletion('a1380000-0000-4000-8000-000000000001',token,0::smallint);
 PERFORM advance_account_deletion('a1380000-0000-4000-8000-000000000001',token,1::smallint);
 PERFORM advance_account_deletion('a1380000-0000-4000-8000-000000000001',token,2::smallint);
 BEGIN
  PERFORM purge_account_deletion_data('a1380000-0000-4000-8000-000000000001',token);
  RAISE EXCEPTION 'Retained dependent gig would be deleted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM gigs WHERE id='a1400000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'Retained gig lost'; END IF;
 IF (SELECT position_id FROM gigs WHERE id='a1400000-0000-4000-8000-000000000001') IS DISTINCT FROM 'b1420000-0000-4000-8000-000000000002'::uuid THEN RAISE EXCEPTION 'Retained role cleared'; END IF;
 IF NOT EXISTS(SELECT 1 FROM clients WHERE id='c1390000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'Partial deletion'; END IF;
END $$;
ROLLBACK;
