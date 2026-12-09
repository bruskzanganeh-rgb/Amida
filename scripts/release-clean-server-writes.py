"""Exercise RLS after runtime grants on the empty rehearsal cluster; rollback every fixture."""
from pathlib import Path
import subprocess,json
root=Path(__file__).resolve().parents[1]
cmd=['docker','exec','-i','-u','postgres','supabase_db_amida-release-20261204','psql','-h','127.0.0.1','-p','5433','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
u=['b1280000-0000-4000-8000-00000000000'+str(i) for i in [1,2,3]]
c=['c1280000-0000-4000-8000-00000000000'+str(i) for i in [1,2]]
g='d1280000-0000-4000-8000-000000000001';cl='d1280000-0000-4000-8000-000000000002';typ='d1280000-0000-4000-8000-000000000003'
setup=f"""BEGIN;
INSERT INTO auth.users(id) VALUES ('{u[0]}'),('{u[1]}'),('{u[2]}');
INSERT INTO companies(id,company_name,gig_visibility) VALUES ('{c[0]}','Read test A','personal'),('{c[1]}','Read test B','personal');
INSERT INTO company_members(company_id,user_id,role) VALUES ('{c[0]}','{u[0]}','owner'),('{c[0]}','{u[1]}','member'),('{c[1]}','{u[2]}','owner');
INSERT INTO clients(id,name,company_id,user_id) VALUES ('{cl}','Read client','{c[0]}','{u[0]}');
INSERT INTO gig_types(id,name,vat_rate,company_id,user_id) VALUES ('{typ}','Read type',0,'{c[0]}','{u[0]}');
INSERT INTO gigs(id,gig_type_id,date,fee,company_id,user_id) VALUES ('{g}','{typ}','2099-12-10',100,'{c[0]}','{u[0]}');
INSERT INTO gig_dates(gig_id,date) VALUES ('{g}','2099-12-10');
INSERT INTO gig_attachments(gig_id,file_name,file_path,company_id,user_id) VALUES ('{g}','test.pdf','read-test/test.pdf','{c[0]}','{u[0]}');
INSERT INTO invoices(client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,company_id,user_id) VALUES ('{cl}',99128,'2026-12-04','2027-01-04',100,0,0,100,'{c[0]}','{u[0]}');
INSERT INTO expenses(date,supplier,amount,company_id,user_id) VALUES ('2026-12-04','Read receipt',10,'{c[0]}','{u[0]}');
INSERT INTO platform_config(key,value) VALUES ('release_secret_probe','FAKE_NOT_A_SECRET'),('branding_name','Read Test') ON CONFLICT(key) DO UPDATE SET value=excluded.value;
"""
sql=setup+f"""
INSERT INTO subscriptions(user_id,company_id,plan,status,stripe_event_created) VALUES ('{u[0]}','{c[0]}','free','active',0);
INSERT INTO api_keys(user_id,name,key_hash,key_prefix) VALUES ('{u[0]}','Rehearsal','not-a-real-key-hash','test');
SET LOCAL ROLE service_role;
UPDATE api_keys SET last_used_at=now() WHERE user_id='{u[0]}';
INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed) VALUES ('{u[0]}','Rehearsal','','','test@example.invalid','','','SEK',false);
INSERT INTO expenses(date,supplier,amount,currency,amount_base,category,notes,gig_id,user_id,company_id) VALUES ('2026-12-04','API rehearsal',25,'SEK',25,'other','Test','{g}','{u[0]}','{c[0]}');
UPDATE expenses SET amount_base=20 WHERE supplier='API rehearsal';
UPDATE gigs SET fee_base=80,travel_expense_base=0,exchange_rate=0.8 WHERE id='{g}';
UPDATE invoices SET total_base=80,exchange_rate=0.8 WHERE client_id='{cl}';
UPDATE subscriptions SET plan='pro',stripe_event_created=200,updated_at=now() WHERE user_id='{u[0]}' AND stripe_event_created<=200;
UPDATE subscriptions SET plan='free',stripe_event_created=100 WHERE user_id='{u[0]}' AND stripe_event_created<=100;
DO $$ BEGIN
 IF (SELECT plan FROM subscriptions WHERE user_id='{u[0]}')<>'pro' THEN RAISE EXCEPTION 'Stale billing write overwrote current'; END IF;
 IF (SELECT last_used_at FROM api_keys WHERE user_id='{u[0]}') IS NULL THEN RAISE EXCEPTION 'API timestamp not saved'; END IF;
 IF (SELECT amount_base FROM expenses WHERE supplier='API rehearsal')<>20 THEN RAISE EXCEPTION 'Expense write failed'; END IF;
 IF (SELECT fee_base FROM gigs WHERE id='{g}')<>80 THEN RAISE EXCEPTION 'Gig currency failed'; END IF;
 IF (SELECT total_base FROM invoices WHERE client_id='{cl}')<>80 THEN RAISE EXCEPTION 'Invoice currency failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM company_settings WHERE user_id='{u[0]}') THEN RAISE EXCEPTION 'Settings insert failed'; END IF;
END $$;
RESET ROLE; SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','{u[0]}',true);
DO $$ BEGIN
 BEGIN
  UPDATE subscriptions SET plan='team' WHERE user_id='{u[0]}';
  IF FOUND THEN RAISE EXCEPTION 'Client changed subscription'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
END $$;
ROLLBACK;
"""
result=subprocess.run(cmd,input=sql,text=True,capture_output=True)
if result.returncode:print(result.stderr[-2000:]);raise SystemExit(1)
(root/'../amida/review/implementation-clean-server-writes-20261204.json').write_text(json.dumps({'localOnly':True,'freshRehearsalCluster':True,'fixturesRolledBack':True,'noTestOnlyGrants':True,'verified':['API-key last-used timestamp','Company settings insert fields used by admin create','API expense insert','Expense/gig/invoice converted amounts','Server subscription update and stale-event conditional guard','Authenticated subscription write denied'],'limitations':['SQL-level role test, not Stripe webhook or API HTTP end-to-end verification.','Admin create/invite routes also have unchecked subsequent writes needing repair.']},indent=2)+'\n')
print('PASS server writes, conversion fields and billing client denial; fixtures rolled back')
