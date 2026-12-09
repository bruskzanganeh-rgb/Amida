BEGIN;
INSERT INTO auth.users(id,email) VALUES('a2050000-0000-4000-8000-000000000001','legacy@example.invalid');
INSERT INTO companies(id,company_name,next_invoice_number) VALUES('c2050000-0000-4000-8000-000000000001','TEST legacy',12);
INSERT INTO clients(id,name,user_id,company_id) VALUES('c2050000-0000-4000-8000-000000000002','TEST client','a2050000-0000-4000-8000-000000000001','c2050000-0000-4000-8000-000000000001');
INSERT INTO gig_types(id,name,vat_rate) VALUES('a2050000-0000-4000-8000-000000000004','TEST concert',0);
INSERT INTO gigs(id,gig_type_id,date,fee,user_id,company_id) VALUES('a2050000-0000-4000-8000-000000000003','a2050000-0000-4000-8000-000000000004','2026-12-10',NULL,'a2050000-0000-4000-8000-000000000001','c2050000-0000-4000-8000-000000000001');
INSERT INTO invoices(invoice_number,client_id,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,status,user_id,company_id)
SELECT n,'c2050000-0000-4000-8000-000000000002','2026-12-05','2027-01-05',100,0,0,100,s::invoice_status,'a2050000-0000-4000-8000-000000000001','c2050000-0000-4000-8000-000000000001' FROM (VALUES(9,'draft'),(10,'sent'),(11,'draft'))x(n,s);

INSERT INTO company_members(company_id,user_id,role) VALUES('c2050000-0000-4000-8000-000000000001','a2050000-0000-4000-8000-000000000001','owner');
INSERT INTO gig_dates(gig_id,date,schedule_text,venue) VALUES
('a2050000-0000-4000-8000-000000000003','2026-12-10','09:00–12:00','Stockholm'),
('a2050000-0000-4000-8000-000000000003','2026-12-11','19:30–21:30','Helsinki');
INSERT INTO expenses(supplier,amount,currency,date,gig_id,is_private) VALUES
('TEST hotel',30,'EUR','2026-12-09','a2050000-0000-4000-8000-000000000003',true),
('TEST travel',330,'SEK','2026-12-10','a2050000-0000-4000-8000-000000000003',false);
INSERT INTO invoice_lines(invoice_id,description,amount,vat_rate) SELECT id,'TEST fee',100,0 FROM invoices;
INSERT INTO invoice_gigs(invoice_id,gig_id) SELECT id,'a2050000-0000-4000-8000-000000000003' FROM invoices;
INSERT INTO gig_attachments(gig_id,file_name,file_path) VALUES('a2050000-0000-4000-8000-000000000003','TEST.pdf','synthetic/no-file.pdf');
COMMIT;
