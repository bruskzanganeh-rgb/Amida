import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
accounts=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
cases=[]
for role in ['free','owner','member']:
 uid=accounts[role]['id']; foreign=accounts['owner' if role=='free' else 'free']['id']; expected=0 if role=='member' else 1
 sql=f"""BEGIN;
 SELECT set_config('release.company',(SELECT company_id::text FROM company_members WHERE user_id='{uid}' AND removed_at IS NULL),true);
 SELECT set_config('release.foreign',(SELECT company_id::text FROM company_members WHERE user_id='{foreign}' AND removed_at IS NULL),true);
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 DO $$ DECLARE n integer; BEGIN
 UPDATE companies SET company_name='TEST profile' WHERE id=current_setting('release.company')::uuid;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>{expected} THEN RAISE EXCEPTION 'Unexpected company write'; END IF;
 UPDATE companies SET company_name='TEST foreign' WHERE id=current_setting('release.foreign')::uuid;
 GET DIAGNOSTICS n=ROW_COUNT; IF n<>0 THEN RAISE EXCEPTION 'Foreign company updated'; END IF;
 IF has_column_privilege('authenticated','companies','id','UPDATE') OR has_column_privilege('authenticated','companies','next_invoice_number','UPDATE') THEN RAISE EXCEPTION 'Unrelated columns granted'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 if r.returncode: print(r.stderr);raise SystemExit(1)
 print('PASS company profile access',role)
 cases.append({'role':role,'ownCompanyRowsUpdated':expected,'otherCompanyDenied':True,'identityAndInvoiceCounterNotGranted':True})
(root/'../amida/review/implementation-company-profile-access-20261204.json').write_text(json.dumps({'localOnly':True,'rolledBack':True,'cases':cases},indent=2)+'\n')
