import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
accounts=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());cases=[]
for role in ['free','owner','member']:
 uid=accounts[role]['id']; foreign=accounts['owner' if role=='free' else 'free']['id']
 sql=f"""BEGIN;
 CREATE TEMP TABLE archive_fixture AS SELECT gen_random_uuid() AS c,gen_random_uuid() AS g,gen_random_uuid() AS i;
 GRANT SELECT ON archive_fixture TO authenticated;
 INSERT INTO clients(id,name,user_id,company_id) SELECT c,'TEST archive identity','{uid}',(SELECT company_id FROM company_members WHERE user_id='{uid}' LIMIT 1) FROM archive_fixture;
 INSERT INTO gig_types(id,name,vat_rate,user_id,company_id) SELECT g,'TEST archive type',25,'{uid}',(SELECT company_id FROM company_members WHERE user_id='{uid}' LIMIT 1) FROM archive_fixture;
 INSERT INTO gigs(id,client_id,gig_type_id,date,fee,status,user_id,company_id) SELECT g,c,g,'2026-12-01',100,'completed','{uid}',(SELECT company_id FROM company_members WHERE user_id='{uid}' LIMIT 1) FROM archive_fixture;
 INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,user_id,company_id)
 SELECT i,c,2000000100,'2026-12-04','2027-01-03',100,25,25,125,'{uid}',(SELECT company_id FROM company_members WHERE user_id='{uid}' LIMIT 1) FROM archive_fixture;
 DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM clients WHERE user_id='{foreign}') THEN RAISE EXCEPTION 'Missing foreign fixture'; END IF; END $$;
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE changed integer;
 BEGIN
 UPDATE clients SET archived_at=now() WHERE id=(SELECT c FROM archive_fixture);
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RAISE EXCEPTION 'Archive denied'; END IF;
 IF NOT EXISTS(SELECT 1 FROM clients WHERE id=(SELECT c FROM archive_fixture) AND archived_at IS NOT NULL AND name='TEST archive identity') THEN RAISE EXCEPTION 'Identity lost'; END IF;
 IF NOT EXISTS(SELECT 1 FROM gigs WHERE id=(SELECT g FROM archive_fixture) AND client_id=(SELECT c FROM archive_fixture) AND fee=100) OR NOT EXISTS(SELECT 1 FROM invoices WHERE id=(SELECT i FROM archive_fixture) AND client_id=(SELECT c FROM archive_fixture) AND total=125) THEN RAISE EXCEPTION 'History changed'; END IF;
 UPDATE clients SET archived_at=NULL WHERE id=(SELECT c FROM archive_fixture);
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>1 THEN RAISE EXCEPTION 'Restore denied'; END IF;
 IF NOT EXISTS(SELECT 1 FROM clients WHERE id=(SELECT c FROM archive_fixture) AND archived_at IS NULL) THEN RAISE EXCEPTION 'Restore failed'; END IF;
 UPDATE clients SET archived_at=now() WHERE user_id='{foreign}';
 GET DIAGNOSTICS changed=ROW_COUNT;IF changed<>0 THEN RAISE EXCEPTION 'Foreign company modified'; END IF;
 END $$;
 ROLLBACK;"""
 result=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 if result.returncode:print(result.stderr);raise SystemExit(1)
 print('PASS archive',role);cases.append({'role':role,'archiveAndRestoreSameClient':True,'gigAndInvoiceIdentityAndAmountsPreserved':True,'foreignCompanyUpdateDenied':True})
(root/'../amida/review/implementation-client-archive-data-20261204.json').write_text(json.dumps({'localOnly':True,'rolledBack':True,'cases':cases,'remaining':['UI archive/restore and new choices are not wired yet','UI mobile/desktop testing still needed']},indent=2)+'\n')
