import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text()); owner=a['owner']['id']
cmd=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
def run(q):
 r=subprocess.run(cmd,input=q,text=True,capture_output=True)
 if r.returncode:raise RuntimeError(r.stderr)
 return r.stdout
company=run(f"SELECT company_id FROM company_members WHERE user_id='{owner}' AND removed_at IS NULL").strip()
cases=[]
for case,expected in [('apple_expired',403),('apple_missing',403),('apple_valid',200),('apple_admin',200)]:
 uid=str(uuid.uuid4()); iid=str(uuid.uuid4());token=str(uuid.uuid4());email=f'test-{uid}@amida.example'
 invited="NULL" if case!='matching_email' and case!='wrong_email' else ("'"+(email if case=='matching_email' else 'someone-else@amida.example')+"'")
 expiry="now()+interval '1 day'" if case=='apple_valid' else ('NULL' if case in ('apple_missing','apple_admin') else "now()-interval '1 second'")
 override='true' if case=='apple_admin' else 'false'
 change=f"UPDATE subscriptions SET plan='team',status='active',payment_provider='apple',admin_override={override},current_period_end={expiry} WHERE user_id='{owner}';"
 if case=='removed_owner':change=f"UPDATE company_members SET removed_at=now() WHERE user_id='{owner}';"
 if case=='inactive_plan':change=f"UPDATE subscriptions SET status='canceled' WHERE user_id='{owner}';"
 if case=='expired':change=f"UPDATE company_invitations SET expires_at=now()-interval '1 day' WHERE id='{iid}';"
 if case=='used':change=f"UPDATE company_invitations SET used_by='{owner}' WHERE id='{iid}';"
 q=f"""BEGIN;
 INSERT INTO auth.users(id,email,aud,role,created_at,updated_at) VALUES('{uid}','{email}','authenticated','authenticated',now(),now());
 INSERT INTO company_invitations(id,company_id,invited_by,invited_email,token) VALUES('{iid}','{company}','{owner}',{invited},'{token}');
 {change}
 SET LOCAL ROLE service_role;
 SELECT 'RESULT=' || complete_registration('{uid}','','','{token}')::text;
 RESET ROLE;
 SELECT 'MEMBERS=' || count(*) FROM company_members WHERE user_id='{uid}';
 ROLLBACK;"""
 output=run(q);result=json.loads(next(x[7:] for x in output.splitlines() if x.startswith('RESULT=')))
 assert result['status']==expected,(case,result)
 count=next(x for x in output.splitlines() if x.startswith('MEMBERS='));assert count==('MEMBERS=1' if expected==200 else 'MEMBERS=0'),(case,count)
 cases.append({'case':case,'status':expected,'membershipCreated':expected==200,'passed':True})
 print('PASS',case)
(root/'../amida/review/implementation-apple-registration-expiry-20261205.json').write_text(json.dumps({'localOnly':True,'allFixturesRolledBack':True,'cases':cases},indent=2))
