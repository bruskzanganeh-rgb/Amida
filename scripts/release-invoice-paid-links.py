import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());results=[]
for role in ['free','owner','member']:
 uid=a[role]['id'];gig_user=a['member' if role=='owner' else 'owner']['id'] if role!='free' else uid
 sql=f"""BEGIN;
 DO $$ DECLARE iid uuid; cid uuid; g public.gigs; one uuid:=gen_random_uuid(); two uuid:=gen_random_uuid(); BEGIN
 SELECT id,company_id INTO STRICT iid,cid FROM invoices WHERE user_id='{uid}' LIMIT 1;
 SELECT * INTO STRICT g FROM gigs WHERE user_id='{uid}' LIMIT 1;
 UPDATE companies SET gig_visibility='personal' WHERE id=cid;
 g.id:=one;g.user_id:='{gig_user}';g.company_id:=cid;g.status:='invoiced';INSERT INTO gigs SELECT g.*;
 g.id:=two;INSERT INTO gigs SELECT g.*;
 DELETE FROM invoice_gigs WHERE invoice_id=iid;
 INSERT INTO invoice_gigs(invoice_id,gig_id) VALUES(iid,one);
 UPDATE invoices SET gig_id=two,status='draft',paid_date=NULL WHERE id=iid;
 PERFORM set_config('release.iid',iid::text,true);PERFORM set_config('release.one',one::text,true);PERFORM set_config('release.two',two::text,true);
 END $$;
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT mark_invoice_paid(current_setting('release.iid')::uuid,'2026-12-04');
 RESET ROLE;
 DO $$ BEGIN
 IF (SELECT count(*) FROM gigs WHERE id IN(current_setting('release.one')::uuid,current_setting('release.two')::uuid) AND status='paid')<>2 THEN RAISE EXCEPTION 'Linked gig missed'; END IF;
 IF (SELECT status FROM invoices WHERE id=current_setting('release.iid')::uuid)<>'paid' THEN RAISE EXCEPTION 'Invoice not paid'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'junctionAndLegacyBothPaid':True,'anotherMembersPersonalGigPreserved':role!='free'})
(root/'../amida/review/implementation-invoice-paid-links-20261204.json').write_text(json.dumps({'localOnly':True,'transactionRollback':True,'cases':results,'usesExistingTrigger':'sync_gig_status_from_invoice'},indent=2)+'\n')
