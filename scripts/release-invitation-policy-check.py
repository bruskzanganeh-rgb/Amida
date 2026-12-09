import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'))
results=[]
for role,removed,spoof,allowed in [('owner',False,False,True),('member',False,False,False),('owner',True,False,False),('owner',False,True,False)]:
 uid=a[role]['id'];by=a['member']['id'] if spoof else uid
 setup=f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}';" if removed else ''
 q=f"BEGIN; GRANT INSERT ON public.company_invitations TO authenticated; {setup} SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{uid}',true); INSERT INTO public.company_invitations(company_id,invited_by) VALUES ('{cid}','{by}'); ROLLBACK;"
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=q,text=True,capture_output=True)
 ok=(r.returncode==0 and 'INSERT 0 1' in r.stdout) if allowed else r.returncode!=0 and 'row-level security' in r.stderr
 label=f'{role}, removed={removed}, spoofed sender={spoof}'
 print(('PASS: ' if ok else 'FAIL: ')+label);results.append({'case':label,'allowed':allowed,'passed':ok})
 if not ok: print(r.stderr);raise SystemExit(1)
(root/'../amida/review/implementation-invitation-policy-tests-20261204.json').write_text(json.dumps({'local_only':True,'rollback':True,'cases':results},indent=2)+'\n')
