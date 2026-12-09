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
-- Archives no longer referenced by invoices must remain discoverable.
INSERT INTO account_external_operations(id,user_id,company_id,kind,state) VALUES
 ('a1850000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001','c1380000-0000-4000-8000-000000000001','mail','finished'),
 ('a1850000-0000-4000-8000-000000000002','a1380000-0000-4000-8000-000000000002',NULL,'mail','finished');
INSERT INTO invoice_mail_dispatches(id,user_id,invoice_id,kind,input_hash,payload,operation_id,state,provider_message_id,first_attempt_at,reconciled_at,archived_at,archived_path)
SELECT 'd1850000-0000-4000-8000-000000000001','a1380000-0000-4000-8000-000000000001',id,'invoice',repeat('a',64),'{}','a1850000-0000-4000-8000-000000000001','accepted','inventory-185-owner',now(),now(),now(),'invoices/older-dispatch.pdf' FROM invoices WHERE invoice_number=99139;
INSERT INTO invoice_mail_dispatches(id,user_id,invoice_id,kind,input_hash,payload,operation_id,state,provider_message_id,first_attempt_at,reconciled_at,archived_at,archived_path)
VALUES ('d1850000-0000-4000-8000-000000000002','a1380000-0000-4000-8000-000000000002',gen_random_uuid(),'reminder',repeat('b',64),'{}','a1850000-0000-4000-8000-000000000002','accepted','inventory-185-other',now(),now(),now(),'invoices/other-dispatch.pdf');

INSERT INTO storage.objects(bucket_id,name,metadata) VALUES
 ('expenses','invoices/original.pdf','{"size":100}'),
 ('expenses','invoices/sent.pdf','{"size":200}'),
 ('expenses','invoices/older-dispatch.pdf','{"size":300}'),
 ('expenses','invoices/other-dispatch.pdf','{"size":900}');
SELECT set_config('request.jwt.claims','{"role":"service_role"}',true);
DO $$ DECLARE actual bigint; BEGIN
 actual:=public.storage_usage_bytes('a1380000-0000-4000-8000-000000000001');
 IF actual<>600 THEN RAISE EXCEPTION 'Archive accounting: expected 600 bytes, received %',actual; END IF;
 -- A current PDF pointer to the same journal archive must not double count.
 UPDATE invoices SET pdf_url='invoices/older-dispatch.pdf' WHERE invoice_number=99139;
 actual:=public.storage_usage_bytes('a1380000-0000-4000-8000-000000000001');
 IF actual<>600 THEN RAISE EXCEPTION 'Duplicate archive count: %',actual; END IF;
 -- A pointer to another sender's archive must not charge this user.
 UPDATE invoices SET pdf_url='invoices/other-dispatch.pdf' WHERE invoice_number=99139;
 actual:=public.storage_usage_bytes('a1380000-0000-4000-8000-000000000001');
 IF actual<>600 THEN RAISE EXCEPTION 'Other sender charged: %',actual; END IF;
 actual:=public.storage_usage_bytes('a1380000-0000-4000-8000-000000000002');
 IF actual<>900 THEN RAISE EXCEPTION 'Other sender usage: %',actual; END IF;
 PERFORM set_config('request.jwt.claims','{"role":"authenticated"}',true);
 BEGIN
  PERFORM public.storage_usage_bytes('a1380000-0000-4000-8000-000000000001');
  RAISE EXCEPTION 'Client could read server aggregate';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
