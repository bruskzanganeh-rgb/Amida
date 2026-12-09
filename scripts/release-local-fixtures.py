"""Seed synthetic company/plan fixtures into the dedicated local database."""
from pathlib import Path
import json, subprocess, uuid
root=Path(__file__).resolve().parents[1]
accounts=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
commands=['BEGIN;']
for role in ['free','pro','owner','member']:
    uid=str(uuid.UUID(accounts[role]['id']))
    group='business' if role in ['owner','member'] else role
    cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/'+group))
    email=accounts[role]['email']
    if email!=f'release-{role}@amida.example': raise SystemExit('Not a synthetic account')
    commands.append(f"INSERT INTO companies(id,company_name,email,gig_visibility) VALUES ('{cid}','Release {group}','company-{group}@amida.example','shared') ON CONFLICT(id) DO NOTHING;")
    member_role='member' if role=='member' else 'owner'
    commands.append(f"INSERT INTO company_members(company_id,user_id,role) VALUES ('{cid}','{uid}','{member_role}') ON CONFLICT(company_id,user_id) DO NOTHING;")
    commands.append(f"INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,onboarding_completed,locale) VALUES ('{uid}','Release {group}','TEST-ONLY','Test venue','{email}','','',true,'en') ON CONFLICT(user_id) DO NOTHING;")
    if role!='member':
        plan='team' if role=='owner' else role
        commands.append(f"INSERT INTO subscriptions(user_id,company_id,plan,status) VALUES ('{uid}','{cid}','{plan}','active') ON CONFLICT(user_id) DO NOTHING;")
commands.append('COMMIT;')
result=subprocess.run(['docker','exec','-i','supabase_db_amida-release-20261204','psql','-U','postgres','-d','postgres','-X','-v','ON_ERROR_STOP=1','-q'],input='\n'.join(commands),text=True,capture_output=True)
if result.returncode: raise SystemExit(result.stderr)
print('Seeded three synthetic companies, four memberships and Free/Pro/Business plan fixtures. No Stripe purchase simulated as verified.')
