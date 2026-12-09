import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'));uid=a['member']['id'];owner=a['owner']['id']
results=[]
for case,restriction,expiry,used,expected in [('reinvite','RELEASE-MEMBER@AMIDA.EXAMPLE','now()+interval \'1 day\'','NULL',200),('wrong email','someone@amida.example','now()+interval \'1 day\'','NULL',403),('expired',a['member']['email'],"now()-interval '1 day'",'NULL',410),('used',a['member']['email'],"now()+interval '1 day'",f"'{owner}'",410)]:
 sql=f"""BEGIN;
UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}';
INSERT INTO public.company_invitations(company_id,invited_by,invited_email,token,expires_at,used_by) VALUES ('{cid}','{owner}','{restriction}','atomic-test-token',{expiry},{used});
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','{uid}',true);
SELECT 'STATUS=' || (public.accept_company_invitation('atomic-test-token')->>'status');
RESET ROLE;
SELECT 'STATE=' || (SELECT count(*) FROM public.company_members WHERE user_id='{uid}' AND removed_at IS NULL) || ':' || (SELECT count(*) FROM public.company_invitations WHERE token='atomic-test-token' AND used_by='{uid}');
ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 state='STATE=1:1' if expected==200 else 'STATE=0:0'
 ok=r.returncode==0 and f'STATUS={expected}' in r.stdout and state in r.stdout
 print(('PASS: ' if ok else 'FAIL: ')+case);results.append({'case':case,'passed':ok})
 if not ok: print(r.stderr,r.stdout);raise SystemExit(1)
(root/'../amida/review/implementation-invitation-accept-tests-20261204.json').write_text(json.dumps({'local_only':True,'rollback':True,'cases':results,'remaining':['Concurrent acceptance','Injected write failure rollback','Full API and signup flow']},indent=2)+'\n')
