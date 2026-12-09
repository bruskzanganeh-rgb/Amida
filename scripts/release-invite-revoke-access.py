import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
owner=str(uuid.UUID(a['owner']['id']));member=str(uuid.UUID(a['member']['id']))
results=[]
for role,uid,expected in [('member',member,'DELETE 0'),('owner',owner,'DELETE 1')]:
 iid=str(uuid.uuid4())
 q=f"BEGIN; INSERT INTO company_invitations(id,company_id,invited_by) SELECT '{iid}',company_id,'{owner}' FROM company_members WHERE user_id='{owner}' AND removed_at IS NULL; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{uid}',true); DELETE FROM company_invitations WHERE id='{iid}' RETURNING id; ROLLBACK;"
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=q,text=True,capture_output=True)
 assert r.returncode==0 and expected in r.stdout,(role,r.stderr)
 results.append({'role':role,'passed':True,'deletedRows':0 if role=='member' else 1});print('PASS',role)
(root/'../amida/review/implementation-invite-revoke-access-20261204.json').write_text(json.dumps({'localOnly':True,'transactionRollback':True,'cases':results},indent=2)+'\n')
