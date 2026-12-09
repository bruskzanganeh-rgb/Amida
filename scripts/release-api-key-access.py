import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
accounts=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
cases=[]
for role in ['free','owner','member']:
 uid=accounts[role]['id']; foreign=accounts['owner' if role=='free' else 'free']['id']; expected=0 if role=='member' else 1
 sql=f"""BEGIN;
 INSERT INTO api_keys(id,user_id,name,key_hash,key_prefix,scopes) VALUES('00000000-0000-4000-8000-000000001112','{foreign}','TEST foreign',repeat('e',64),'TEST',ARRAY['read:gigs']);
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 DO $$ DECLARE n integer; kid uuid; BEGIN
 INSERT INTO api_keys(name,key_hash,key_prefix,scopes) VALUES('TEST own',repeat('d',64),'TEST',ARRAY['read:gigs']) RETURNING id INTO kid;
 IF kid IS NULL THEN RAISE EXCEPTION 'No creation confirmation'; END IF;
 DELETE FROM api_keys WHERE id=kid; GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>1 THEN RAISE EXCEPTION 'Own delete denied'; END IF;
 DELETE FROM api_keys WHERE id='00000000-0000-4000-8000-000000001112'; GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>0 THEN RAISE EXCEPTION 'Foreign key deleted'; END IF;
 IF has_column_privilege('authenticated','api_keys','key_hash','SELECT') OR has_column_privilege('authenticated','api_keys','user_id','INSERT') THEN RAISE EXCEPTION 'Unneeded privilege'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 if r.returncode: print(r.stderr);raise SystemExit(1)
 print('PASS API key access',role)
 cases.append({'role':role,'createOwnerFromSession':True,'ownDeleteAllowed':True,'otherUserDeleteDenied':True,'hashReadAndOwnerInsertNotGranted':True})
(root/'../amida/review/implementation-api-key-access-20261204.json').write_text(json.dumps({'localOnly':True,'rolledBack':True,'cases':cases},indent=2)+'\n')
