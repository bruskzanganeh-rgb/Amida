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
cases=[]
for actor,mode,gigcount,tenantcount in [(0,'personal',1,1),(1,'personal',0,1),(2,'shared',0,0),(1,'shared',1,1)]:
 sql=setup+f"UPDATE companies SET gig_visibility='{mode}' WHERE id='{c[0]}'; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{u[actor]}',true);"+f"""
DO $$ BEGIN
 IF (SELECT count(*) FROM gigs WHERE id='{g}') <> {gigcount} THEN RAISE EXCEPTION 'Gig scope failed'; END IF;
 IF (SELECT count(*) FROM gig_dates WHERE gig_id='{g}') <> {gigcount} THEN RAISE EXCEPTION 'Dates scope failed'; END IF;
 IF (SELECT count(*) FROM gig_attachments WHERE gig_id='{g}') <> {gigcount} THEN RAISE EXCEPTION 'Attachment scope failed'; END IF;
 IF (SELECT count(*) FROM clients WHERE id='{cl}') <> {tenantcount} THEN RAISE EXCEPTION 'Client scope failed'; END IF;
 IF (SELECT count(*) FROM invoices WHERE client_id='{cl}') <> {tenantcount} THEN RAISE EXCEPTION 'Invoice scope failed'; END IF;
 IF (SELECT count(*) FROM expenses WHERE company_id='{c[0]}') <> {tenantcount} THEN RAISE EXCEPTION 'Receipt scope failed'; END IF;
 IF EXISTS (SELECT 1 FROM platform_config WHERE key='release_secret_probe') THEN RAISE EXCEPTION 'Provider secret exposed'; END IF;
 IF NOT EXISTS (SELECT 1 FROM platform_config WHERE key='branding_name') THEN RAISE EXCEPTION 'Public branding unreadable'; END IF;
 IF EXISTS (SELECT 1 FROM admin_users) THEN RAISE EXCEPTION 'Admin list exposed'; END IF;
END $$;
RESET ROLE; SET LOCAL ROLE service_role;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM platform_config WHERE key='release_secret_probe') THEN RAISE EXCEPTION 'Server config unreadable'; END IF;
END $$;
ROLLBACK;
"""
 result=subprocess.run(cmd,input=sql,text=True,capture_output=True)
 if result.returncode:print(result.stderr[-2000:]);raise SystemExit(1)
 cases.append({'actor':['owner','member','outsider'][actor],'visibility':mode,'privateGigAndChildren':True,'companyInvoicesClientsReceipts':True,'providerSecretHidden':True,'brandingVisible':True,'serverConfigReadable':True});print('PASS',cases[-1]['actor'],mode)
(root/'../amida/review/implementation-clean-read-access-20261204.json').write_text(json.dumps({'localOnly':True,'isolatedFreshCluster':True,'fixturesRolledBack':True,'noTestOnlyGrants':True,'cases':cases},indent=2)+'\n')
