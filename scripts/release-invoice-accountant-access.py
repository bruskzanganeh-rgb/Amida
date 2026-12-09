import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
accounts=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
cases=[]
for role in ['free','owner','member']:
 uid=accounts[role]['id']; foreign=accounts['owner' if role=='free' else 'free']['id']
 sql=f"""BEGIN;
 SELECT set_config('release.own_invoice',(SELECT id::text FROM invoices WHERE user_id='{uid}' LIMIT 1),true);
 SELECT set_config('release.foreign_invoice',(SELECT id::text FROM invoices WHERE user_id='{foreign}' LIMIT 1),true);
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 DO $$ DECLARE n integer; BEGIN
 UPDATE invoices SET sent_to_accountant_at=now() WHERE id=current_setting('release.own_invoice')::uuid;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>1 THEN RAISE EXCEPTION 'Own invoice not updated'; END IF;
 UPDATE invoices SET sent_to_accountant_at=NULL WHERE id=current_setting('release.foreign_invoice')::uuid;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Foreign invoice updated'; END IF;
 IF has_column_privilege('authenticated','invoices','user_id','UPDATE') OR has_column_privilege('authenticated','invoices','company_id','UPDATE') THEN RAISE EXCEPTION 'Identity update granted'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 if r.returncode: print(r.stderr);raise SystemExit(1)
 print('PASS accountant access',role)
 cases.append({'role':role,'ownInvoiceAllowed':True,'foreignCompanyDenied':True,'identityColumnsNotGranted':True})
(root/'../amida/review/implementation-invoice-accountant-access-20261204.json').write_text(json.dumps({'localOnly':True,'rolledBack':True,'cases':cases},indent=2)+'\n')
