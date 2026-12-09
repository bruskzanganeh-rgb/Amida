import json,uuid,subprocess
from pathlib import Path
r=Path(__file__).resolve().parents[1]
a=json.loads((r/'.release-test/supabase/.env.local.accounts.json').read_text())
c=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-sponsor-category'))
s=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-sponsor'))
q=["BEGIN;",f"INSERT INTO instrument_categories(id,name,slug,sort_order) VALUES ('{c}','TEST sponsor category','release-test-sponsor',9999) ON CONFLICT(id) DO NOTHING;",f"INSERT INTO sponsors(id,name,instrument_category_id,website_url,display_prefix,active,priority) VALUES ('{s}','TEST Music Partner','{c}','https://example.com','Sponsored by',true,9999) ON CONFLICT(id) DO NOTHING;"]
for role in ['free','owner','member']:
 assert a[role]['email']==f'release-{role}@amida.example'
 uid=str(uuid.UUID(a[role]['id']))
 q.append(f"INSERT INTO user_categories(user_id,category_id) VALUES ('{uid}','{c}') ON CONFLICT(user_id,category_id) DO NOTHING;")
q.append('COMMIT;')
subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1','-q'],input='\n'.join(q),text=True,check=True)
print('Local sponsor fixture added for Free and Business comparison. No external requests.')
