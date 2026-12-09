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
DO $$ DECLARE inv uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); result jsonb; op uuid; token uuid; refs jsonb; BEGIN
 SELECT id INTO inv FROM invoices WHERE invoice_number=99139;
 PERFORM prepare_invoice_mail_dispatch(a,'a1380000-0000-4000-8000-000000000001',inv,'invoice',repeat('c',64),'{"attachments":[{"contentType":"application/pdf","content":"YWJjZGVm"}]}');
 PERFORM prepare_invoice_mail_dispatch(b,'a1380000-0000-4000-8000-000000000001',inv,'invoice',repeat('d',64),'{"attachments":[{"contentType":"application/pdf","content":"YWJjZGVm"}]}');
 result:=claim_invoice_mail_with_archive(a,'a1380000-0000-4000-8000-000000000001',0,606);
 IF result->>'outcome'<>'send' THEN RAISE EXCEPTION 'First slot rejected %',result; END IF;
 op:=(result#>>'{dispatch,operation_id}')::uuid;
 result:=claim_invoice_mail_with_archive(b,'a1380000-0000-4000-8000-000000000001',0,606);
 IF result->>'outcome'<>'storage_quota_exhausted' THEN RAISE EXCEPTION 'Over capacity admitted %',result; END IF;
 IF EXISTS(SELECT 1 FROM invoice_mail_dispatches WHERE id=b AND first_attempt_at IS NOT NULL) THEN RAISE EXCEPTION 'Rejected send attempted'; END IF;
 result:=claim_invoice_mail_with_archive(a,'a1380000-0000-4000-8000-000000000001',0,606);
 IF result->>'outcome'<>'busy' THEN RAISE EXCEPTION 'Lease not respected'; END IF;
 IF (SELECT reserved_bytes FROM account_external_operations WHERE id=op)<>6 THEN RAISE EXCEPTION 'Repeated reservation'; END IF;
 INSERT INTO storage.objects(bucket_id,name,metadata) VALUES('expenses','invoices/'||inv||'/dispatch-'||a||'.pdf','{"size":6}');
 IF storage_usage_bytes('a1380000-0000-4000-8000-000000000001')<>600 THEN RAISE EXCEPTION 'Unknown upload double counted'; END IF;
 PERFORM accept_invoice_mail_dispatch(a,'a1380000-0000-4000-8000-000000000001','reservation-test');
 UPDATE invoice_mail_dispatches SET reconciled_at=now() WHERE id=a;
 PERFORM complete_invoice_mail_archive(a,'a1380000-0000-4000-8000-000000000001');
 -- The prior legacy pointer remains accounted: original100 + legacy200 + older300 + new6.
 IF storage_usage_bytes('a1380000-0000-4000-8000-000000000001')<>606 THEN RAISE EXCEPTION 'Archive transfer mismatch'; END IF;
 IF (SELECT state FROM account_external_operations WHERE id=op)<>'finished' THEN RAISE EXCEPTION 'Reservation not released'; END IF;
 result:=claim_invoice_mail_with_archive(a,'a1380000-0000-4000-8000-000000000001',0,1);
 IF result->>'outcome'<>'accepted' THEN RAISE EXCEPTION 'Accepted replay blocked or resent'; END IF;
 IF (SELECT count(*) FROM invoice_legacy_archives WHERE invoice_id=inv AND file_path='invoices/sent.pdf')<>1 THEN RAISE EXCEPTION 'Legacy PDF not preserved once'; END IF;
 PERFORM complete_invoice_mail_archive(a,'a1380000-0000-4000-8000-000000000001');
 IF (SELECT count(*) FROM invoice_legacy_archives WHERE invoice_id=inv)<>1 THEN RAISE EXCEPTION 'Legacy replay duplicated'; END IF;
 token:=(claim_account_deletion('a1380000-0000-4000-8000-000000000001')->>'lease_token')::uuid;
 PERFORM freeze_account_deletion('a1380000-0000-4000-8000-000000000001',token);
 refs:=account_deletion_file_references('a1380000-0000-4000-8000-000000000001',token);
 IF NOT (refs->'candidates' @> '[{"bucket":"expenses","value":"invoices/sent.pdf"}]'::jsonb) THEN RAISE EXCEPTION 'Legacy PDF missing from deletion manifest'; END IF;
 IF refs->'candidates' @> '[{"bucket":"expenses","value":"invoices/other-dispatch.pdf"}]'::jsonb THEN RAISE EXCEPTION 'Other archive selected'; END IF;
 IF has_table_privilege('authenticated','public.invoice_legacy_archives','select') OR has_table_privilege('service_role','public.invoice_legacy_archives','select') THEN RAISE EXCEPTION 'Private archive table exposed'; END IF;
 IF has_function_privilege('service_role','public.claim_invoice_mail_dispatch(uuid,uuid,bigint)','execute') THEN RAISE EXCEPTION 'Old bypass accessible'; END IF;
END $$;
ROLLBACK;
