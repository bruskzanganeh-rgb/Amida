BEGIN;
INSERT INTO auth.users(id,email) VALUES('a2050000-0000-4000-8000-000000000001','legacy@example.invalid');
INSERT INTO companies(id,company_name,next_invoice_number) VALUES('c2050000-0000-4000-8000-000000000001','TEST legacy',12);
INSERT INTO clients(id,name,user_id,company_id) VALUES('c2050000-0000-4000-8000-000000000002','TEST client','a2050000-0000-4000-8000-000000000001','c2050000-0000-4000-8000-000000000001');
INSERT INTO gig_types(id,name,vat_rate) VALUES('a2050000-0000-4000-8000-000000000004','TEST concert',0);
INSERT INTO gigs(id,gig_type_id,date,fee,user_id,company_id) VALUES('a2050000-0000-4000-8000-000000000003','a2050000-0000-4000-8000-000000000004','2026-12-10',NULL,'a2050000-0000-4000-8000-000000000001','c2050000-0000-4000-8000-000000000001');
INSERT INTO invoices(invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status,user_id,company_id)
SELECT n,'c2050000-0000-4000-8000-000000000002','2026-12-05','2027-01-05',100,0,0,100,s::invoice_status,'a2050000-0000-4000-8000-000000000001','c2050000-0000-4000-8000-000000000001' FROM (VALUES(9,'draft'),(10,'sent'),(11,'draft'))x(n,s);
DELETE FROM invoices WHERE company_id='c2050000-0000-4000-8000-000000000001' AND invoice_number=9;
DO $$ BEGIN IF (SELECT next_invoice_number FROM companies WHERE id='c2050000-0000-4000-8000-000000000001')<>12 THEN RAISE EXCEPTION 'Older draft rewound counter'; END IF; END $$;
DELETE FROM invoices WHERE company_id='c2050000-0000-4000-8000-000000000001' AND invoice_number=11;
DO $$ BEGIN IF (SELECT next_invoice_number FROM companies WHERE id='c2050000-0000-4000-8000-000000000001')<>11 THEN RAISE EXCEPTION 'Latest draft not released'; END IF; END $$;
DELETE FROM invoices WHERE company_id='c2050000-0000-4000-8000-000000000001' AND invoice_number=10;
DO $$ BEGIN
 IF (SELECT next_invoice_number FROM companies WHERE id='c2050000-0000-4000-8000-000000000001')<>11 THEN RAISE EXCEPTION 'Sent invoice rewound counter'; END IF;
 IF (SELECT fee FROM gigs WHERE id='a2050000-0000-4000-8000-000000000003') IS NOT NULL THEN RAISE EXCEPTION 'Missing fee changed'; END IF;
END $$;
ROLLBACK;
