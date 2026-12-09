import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'));other=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/free'));uid=a['member']['id'];owner=a['owner']['id'];tid='44444444-0000-0000-0000-000000000001'
cases=[('client own company','authenticated',uid,cid,False,True,'client'),('client forged identity','authenticated',owner,cid,False,False,'client'),('client other company','authenticated',uid,other,False,False,'client'),('removed member','authenticated',uid,cid,True,False,'client'),('anonymous','anon',uid,cid,False,False,'client'),('gig own company','authenticated',uid,cid,False,True,'gig'),('gig other company','authenticated',uid,other,False,False,'gig')]
results=[]
for name,role,target,company,removed,allowed,kind in cases:
 setup=f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}';" if removed else ''
 call=f"public.create_client('{target}','{company}','RPC test client')" if kind=='client' else f"public.create_gig('{target}','{company}','2026-12-10','{tid}',p_fee=>100)"
 q=f"BEGIN; INSERT INTO public.gig_types(id,name,vat_rate,company_id,user_id) VALUES ('{tid}','RPC test',0,'{cid}','{owner}'); {setup} SET LOCAL ROLE {role}; SELECT set_config('request.jwt.claim.sub','{uid}',true); SELECT set_config('request.jwt.claim.role','{role}',true); SELECT {call}; ROLLBACK;"
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=q,text=True,capture_output=True)
 ok=r.returncode==0 if allowed else r.returncode!=0 and ('Active membership required' in r.stderr or 'permission denied for function' in r.stderr)
 print(('PASS: ' if ok else 'FAIL: ')+name);results.append({'case':name,'passed':ok})
 if not ok: print(r.stderr);raise SystemExit(1)
(root/'../amida/review/implementation-creation-rpc-tests-20261204.json').write_text(json.dumps({'local_only':True,'rollback':True,'cases':results},indent=2)+'\n')
