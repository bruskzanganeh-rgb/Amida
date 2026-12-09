BEGIN;
INSERT INTO auth.users(id,email) VALUES('a2070000-0000-4000-8000-000000000001','probe-owner@example.invalid'),('a2070000-0000-4000-8000-000000000002','probe-other@example.invalid');
INSERT INTO companies(id,company_name) VALUES('c2070000-0000-4000-8000-000000000001','TEST probe');
INSERT INTO company_members(company_id,user_id,role) VALUES('c2070000-0000-4000-8000-000000000001','a2070000-0000-4000-8000-000000000001','owner');
INSERT INTO clients(id,name,user_id,company_id) VALUES('c2070000-0000-4000-8000-000000000002','TEST client','a2070000-0000-4000-8000-000000000001','c2070000-0000-4000-8000-000000000001');
INSERT INTO invoices(id,invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status,user_id,company_id) VALUES('a2070000-0000-4000-8000-000000000003',1,'c2070000-0000-4000-8000-000000000002','2026-12-05','2027-01-05',100,0,0,100,'draft','a2070000-0000-4000-8000-000000000001','c2070000-0000-4000-8000-000000000001');
SELECT set_config('request.jwt.claims','{"role":"authenticated","sub":"a2070000-0000-4000-8000-000000000001"}',true);
SET LOCAL ROLE authenticated;
DO $$ BEGIN
 BEGIN
INSERT INTO invoices(id,invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status,user_id,company_id) VALUES('a2070000-0000-4000-8000-000000000004',2,'c2070000-0000-4000-8000-000000000002','2026-12-05','2027-01-05',100,0,0,100,'draft','a2070000-0000-4000-8000-000000000002','c2070000-0000-4000-8000-000000000001');
 RAISE EXCEPTION 'Spoofed creation unexpectedly permitted';
 EXCEPTION WHEN insufficient_privilege THEN RAISE NOTICE 'Spoofed invoice creation denied'; END;
INSERT INTO invoices(invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status) VALUES(3,'c2070000-0000-4000-8000-000000000002','2026-12-05','2027-01-05',100,0,0,100,'draft');
 IF NOT EXISTS(SELECT 1 FROM invoices WHERE invoice_number=3 AND user_id=auth.uid() AND company_id=public.get_user_company_id()) THEN RAISE EXCEPTION 'Normal creation failed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
