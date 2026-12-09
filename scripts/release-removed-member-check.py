import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'))
results=[]
for role in ['owner','member']:
 for removed in [False,True]:
  uid=str(uuid.UUID(a[role]['id']))
  setup=f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}';" if removed else ''
  sql=f"""BEGIN; {setup}
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','{uid}',true);
SELECT 'RESULT=' || public.is_company_member('{cid}') || ':' || (SELECT count(*) FROM public.companies WHERE id='{cid}') || ':' || public.is_active_company_owner('{cid}');
ROLLBACK;"""
  r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
  expected='RESULT=false:0:false' if removed else 'RESULT=true:1:'+('true' if role=='owner' else 'false')
  assert r.returncode==0 and expected in r.stdout,(role,removed,r.stderr,r.stdout)
  label=f'{role}: '+('removed loses company access and ownership' if removed else 'active retains company access')
  print('PASS: '+label);results.append({'case':label,'passed':True})
(root/'../amida/review/implementation-removed-member-tests-20261204.json').write_text(json.dumps({'local_only':True,'transaction_rollback':True,'cases':results},indent=2)+'\n')
