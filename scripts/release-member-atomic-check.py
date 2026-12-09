import json,subprocess,uuid
from pathlib import Path
u,c=map(str,[uuid.uuid4(),uuid.uuid4()])
base=f"BEGIN; INSERT INTO auth.users(id,email) VALUES('{u}','member-{u}@example.invalid'); INSERT INTO companies(id,company_name) VALUES('{c}','Keep company'); INSERT INTO company_members(company_id,user_id,role,full_name) VALUES('{c}','{u}','member','Before'); SELECT set_config('request.jwt.claims','{{\"role\":\"service_role\"}}',true);"
call=f"SELECT complete_member_setup('{u}','{{\"full_name\":\"After\",\"phone\":\"123\"}}');"
checks=f"SELECT 'STATE='||full_name||':'||(SELECT count(*) FROM company_settings WHERE user_id='{u}' AND phone='123' AND onboarding_completed) FROM company_members WHERE user_id='{u}';"
cases=[('first save and retry',call+call,'STATE=After:1')]
fail=f"CREATE FUNCTION public.release_member_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END; $$; CREATE TRIGGER release_member_fail BEFORE INSERT OR UPDATE ON company_settings FOR EACH ROW EXECUTE FUNCTION public.release_member_fail(); DO $$ BEGIN PERFORM complete_member_setup('{u}','{{\"full_name\":\"After\",\"phone\":\"123\"}}'); RAISE EXCEPTION 'missing failure'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'injected' THEN RAISE; END IF; END; $$;"
cases.append(('settings failure rolls back member name',fail,'STATE=Before:0'))
cases.append(('removed member denied',f"UPDATE company_members SET removed_at=now() WHERE user_id='{u}'; DO $$ BEGIN PERFORM complete_member_setup('{u}','{{}}'); RAISE EXCEPTION 'missing denial'; EXCEPTION WHEN insufficient_privilege THEN NULL; END; $$;",'STATE=Before:0'))
cases.append(('non-service denied',f"SELECT set_config('request.jwt.claims','{{\"role\":\"authenticated\"}}',true); DO $$ BEGIN PERFORM complete_member_setup('{u}','{{}}'); RAISE EXCEPTION 'missing denial'; EXCEPTION WHEN insufficient_privilege THEN NULL; END; $$;",'STATE=Before:0'))
cases.append(('omitted fields preserve saved values',call+f"SELECT complete_member_setup('{u}','{{}}');",'STATE=After:1'))
results=[]
for name,body,expected in cases:
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=base+body+checks+f"DO $$ BEGIN IF (SELECT company_name FROM companies WHERE id='{c}')<>'Keep company' THEN RAISE EXCEPTION 'company changed'; END IF; END; $$;ROLLBACK;",text=True,capture_output=True)
 if r.returncode or expected not in r.stdout:print('FAIL',name,r.stderr,r.stdout);raise SystemExit(1)
 print('PASS',name);results.append({'case':name,'passed':True})
Path('../amida/review/implementation-member-atomic-20261204.json').write_text(json.dumps({'localOnly':True,'fixturesRolledBack':True,'cases':results,'remaining':['Actual HTTP member setup and reload']},indent=2)+'\n')
