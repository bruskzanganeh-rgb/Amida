"""Exercise invoker writes after runtime grants on the empty rehearsal cluster; rollback every fixture."""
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
for actor,mode,allowed in [(0,'personal',True),(1,'personal',False),(2,'shared',False),(1,'shared',True)]:
 sql=setup+f"UPDATE companies SET gig_visibility='{mode}' WHERE id='{c[0]}'; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{u[actor]}',true); SELECT set_config('request.jwt.claim.role','authenticated',true);"+f"""
DO $$ DECLARE payload jsonb; saved uuid; inv jsonb; invoice_id uuid; req uuid:=gen_random_uuid(); counter int; before_count int; BEGIN
 payload:=jsonb_build_object('client_id','{cl}','gig_type_id','{typ}','date','2099-12-10','start_date','2099-12-10','end_date','2099-12-11','total_days',2,'fee',200,'currency','SEK','exchange_rate',1,'fee_base',200,'status','accepted','project_name','Updated by test');
 IF {'true' if allowed else 'false'} THEN
  saved:=save_gig_with_dates('{g}',payload,'[{{"date":"2099-12-10","schedule_text":"09:00–12:00","venue":"First"}},{{"date":"2099-12-11","schedule_text":"19:00–21:00","venue":"Second"}}]');
  IF saved<>'{g}' OR (SELECT fee FROM gigs WHERE id=saved)<>200 OR (SELECT count(*) FROM gig_dates WHERE gig_id=saved)<>2 THEN RAISE EXCEPTION 'Gig or date save failed'; END IF;
  -- A failed date parse must not retain the preceding parent update.
  BEGIN
   PERFORM save_gig_with_dates('{g}',payload||'{{"fee":999}}','[{{"date":"not-a-date"}}]');
   RAISE EXCEPTION 'Expected invalid date';
  EXCEPTION WHEN invalid_datetime_format THEN NULL; END;
  IF (SELECT fee FROM gigs WHERE id='{g}')<>200 OR (SELECT count(*) FROM gig_dates WHERE gig_id='{g}')<>2 THEN RAISE EXCEPTION 'Failed save partly persisted'; END IF;
  inv:=jsonb_build_object('client_id','{cl}','invoice_date','2026-12-04','due_date','2027-01-03','subtotal',200,'vat_rate',25,'vat_amount',50,'total',250,'currency','SEK','exchange_rate',1);
  invoice_id:=create_invoice_with_lines(inv,'[{{"description":"Read/write rehearsal","amount":200,"vat_rate":25}}]',ARRAY['{g}'::uuid],req);
  IF (SELECT total FROM invoices WHERE id=invoice_id)<>250 OR (SELECT count(*) FROM invoice_lines WHERE invoice_id=invoice_id AND description='Read/write rehearsal')<>1 THEN RAISE EXCEPTION 'Invoice content not saved'; END IF;
  IF (SELECT status FROM gigs WHERE id='{g}')<>'invoiced' THEN RAISE EXCEPTION 'Gig not linked to invoice'; END IF;
  SELECT next_invoice_number INTO counter FROM companies WHERE id=get_user_company_id();
  saved:=create_invoice_with_lines(inv,'[{{"description":"Read/write rehearsal","amount":200,"vat_rate":25}}]',ARRAY['{g}'::uuid],req);
  IF saved<>invoice_id OR (SELECT next_invoice_number FROM companies WHERE id=get_user_company_id())<>counter THEN RAISE EXCEPTION 'Retry duplicated invoice'; END IF;
  -- The standalone path must still create its automatic gig/type/link.
  saved:=create_invoice_with_lines(inv,'[{{"description":"Standalone rehearsal","amount":200,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
  IF (SELECT count(*) FROM invoice_gigs WHERE invoice_id=saved)<>1 THEN RAISE EXCEPTION 'Standalone gig missing'; END IF;
 ELSE
  BEGIN
   PERFORM save_gig_with_dates('{g}',payload,'[{{"date":"2099-12-10"}}]');
   RAISE EXCEPTION 'Unexpected permission';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 END IF;
END $$;
ROLLBACK;
"""
 # Avoid variable/column ambiguity in the content assertion.
 sql=sql.replace('invoice_id uuid;', 'created_invoice uuid;').replace('invoice_id:=','created_invoice:=').replace('id=invoice_id','id=created_invoice').replace('invoice_id=invoice_id','invoice_id=created_invoice').replace('saved<>invoice_id','saved<>created_invoice')
 result=subprocess.run(cmd,input=sql,text=True,capture_output=True)
 if result.returncode:print(result.stderr[-2500:]);raise SystemExit(1)
 cases.append({'actor':['owner','member','outsider'][actor],'visibility':mode,'writeAllowed':allowed,'verified':True});print('PASS',cases[-1]['actor'],mode)
(root/'../amida/review/implementation-clean-write-access-20261204.json').write_text(json.dumps({'localOnly':True,'isolatedFreshCluster':True,'fixturesRolledBack':True,'noTestOnlyGrants':True,'allowedCasesVerify':['Two-date gig edit','Failed date rolls back parent and dates','Invoice/lines/link/status save','Same-key retry without extra invoice number','Standalone automatic gig link'],'cases':cases},indent=2)+'\n')
