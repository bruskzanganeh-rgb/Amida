"""Transactional checks against the dedicated local database; all writes roll back."""
import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
member=str(uuid.UUID(a['member']['id'])); owner=str(uuid.UUID(a['owner']['id']))
other=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/free'))
tests=[
 ('member changes own name','member',f"UPDATE public.company_members SET full_name='Test renamed' WHERE user_id='{member}'",True),
 ('member promotes self','member',f"UPDATE public.company_members SET role='owner' WHERE user_id='{member}'",False),
 ('member changes company','member',f"UPDATE public.company_members SET company_id='{other}' WHERE user_id='{member}'",False),
 ('member replaces identity','member',f"UPDATE public.company_members SET user_id='{owner}' WHERE user_id='{member}'",False),
 ('member removes self','member',f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{member}'",False),
 ('owner renames member','owner',f"UPDATE public.company_members SET full_name='Owner renamed' WHERE user_id='{member}'",True),
 ('owner removes member','owner',f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{member}'",True),
 ('owner removes own ownership','owner',f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{owner}'",False),
]
results=[]
for name,role,statement,allowed in tests:
 uid=str(uuid.UUID(a[role]['id']))
 sql=f"BEGIN; GRANT UPDATE ON public.company_members TO authenticated; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{uid}',true); {statement} RETURNING user_id; ROLLBACK;"
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 if allowed: ok=r.returncode==0 and 'UPDATE 1' in r.stdout
 else: ok=r.returncode!=0 and ('Membership identity' in r.stderr or 'Only an active owner' in r.stderr)
 print(('PASS' if ok else 'FAIL')+': '+name)
 results.append({'case':name,'passed':ok})
 if not ok: print(r.stderr);raise SystemExit(1)
(root/'../amida/review/implementation-membership-tests-20261204.json').write_text(json.dumps({'local_only':True,'transaction_rollback':True,'cases':results},indent=2)+'\n')
