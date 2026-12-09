import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());uid=a['free']['id'];member=a['member']['id']
results=[]
for name,role,sql,expected,fail in [
 ('cannot upgrade own plan','authenticated',f"WITH changed AS (UPDATE subscriptions SET plan='team',admin_override=true WHERE user_id='{uid}' RETURNING id) SELECT 'CHANGED='||count(*) FROM changed;",'CHANGED=0',False),
 ('cannot insert own paid plan','authenticated',f"INSERT INTO subscriptions(user_id,plan,status) VALUES('{member}','team','active');",'row-level security',True),
 ('server can save verified plan','service_role',f"WITH changed AS (UPDATE subscriptions SET plan='pro' WHERE user_id='{uid}' RETURNING id) SELECT 'CHANGED='||count(*) FROM changed;",'CHANGED=1',False),
]:
 actor=member if 'insert' in name else uid
 query=f"BEGIN; GRANT SELECT,UPDATE,INSERT ON public.subscriptions TO {role}; SET LOCAL ROLE {role}; SELECT set_config('request.jwt.claim.sub','{actor}',true); SELECT set_config('request.jwt.claim.role','{role}',true);"+sql+'ROLLBACK;'
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=query,text=True,capture_output=True)
 ok=(r.returncode!=0 and expected in r.stderr) if fail else (r.returncode==0 and expected in r.stdout)
 print(('PASS ' if ok else 'FAIL ')+name)
 if not ok:print(r.stderr,r.stdout);raise SystemExit(1)
 results.append({'case':name,'passed':True})
(root/'../amida/review/implementation-subscription-write-20261204.json').write_text(json.dumps({'local_only':True,'rollback':True,'cases':results,'remaining':['Full Stripe lifecycle','Price and ownership validation','Webhook save failures']},indent=2)+'\n')
