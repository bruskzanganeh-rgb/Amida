"""Rehearse application migrations in a new local-only database; never reset the app database."""
from pathlib import Path
import subprocess, json, hashlib, re
root=Path(__file__).resolve().parents[1]
BIN='/opt/homebrew/opt/libpq/bin/'
# Separate temporary cluster, never the main PostgreSQL port 5432.
container='supabase_db_amida-release-20261204'
def run(sql):
 return subprocess.run(['docker','exec','-i','-u','postgres',container,'psql','-h','127.0.0.1','-p','5433','-d','postgres','-X','-qAt','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
def require(result,stage):
 if result.returncode:
  print('FAILED:',stage);print(result.stderr[-2000:]);raise SystemExit(1)
exists=run("SELECT to_regclass('release_test.applied')");require(exists,'isolated cluster check')
if not exists.stdout.strip():
 # Recreate platform role attributes without copying credentials or users.
 roles=subprocess.run([BIN+'psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-c',"SELECT json_agg(json_build_object('name',rolname,'super',rolsuper,'inherit',rolinherit,'create_role',rolcreaterole,'create_db',rolcreatedb,'login',rolcanlogin,'replication',rolreplication,'bypass',rolbypassrls)) FROM pg_roles WHERE rolname NOT LIKE 'pg_%' AND rolname <> 'postgres'"],text=True,capture_output=True,check=True)
 for role in json.loads(roles.stdout):
  options=' '.join(('' if role[k] else 'NO')+v for k,v in [('super','SUPERUSER'),('inherit','INHERIT'),('create_role','CREATEROLE'),('create_db','CREATEDB'),('login','LOGIN'),('replication','REPLICATION'),('bypass','BYPASSRLS')])
  if run("SELECT 1 FROM pg_roles WHERE rolname='"+role['name'].replace("'","''")+"'").stdout.strip():continue
  require(run('CREATE ROLE "'+role['name'].replace('"','""')+'" '+options+';'),'platform role')
 require(run('CREATE SCHEMA IF NOT EXISTS extensions; CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions; CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions; ALTER DATABASE postgres SET search_path=public,extensions;'),'platform extensions')
 entries=(root/'.release-test/rehearsal-platform.list').read_text().splitlines()
 entries=[line for line in entries if ' POLICY ' not in line]
 lst=root/'.release-test/rehearsal-platform-filtered.list';lst.write_text('\n'.join(entries)+'\n')
 structure=subprocess.run([BIN+'pg_restore','--no-owner','-f','-','-L',str(lst),str(root/'.release-test/rehearsal-platform.dump')],text=True,capture_output=True,check=True).stdout
 require(run(structure),'platform auth and storage structure')
 require(run('CREATE SCHEMA release_test; CREATE TABLE release_test.applied(name text primary key,sha256 text not null);'),'replay journal')
excluded={'050_restore_deleted_gigs.sql','051_create_test_company.sql'}
files=[root/'supabase/schema.sql']+sorted((root/'supabase/migrations').glob('[0-9]*.sql'))
for p in files:
 if p.name in excluded:continue
 source=p.read_text()
 if p.name=='schema.sql':
  start=source.index('-- Insert default company settings');end=source.index('-- Create indexes',start)
  source=source[:start]+source[end:]
 digest=hashlib.sha256(source.encode()).hexdigest()
 old=run("SELECT sha256 FROM release_test.applied WHERE name='"+p.name+"'");require(old,'journal read')
 if old.stdout.strip():
  assert old.stdout.strip()==digest,'Previously applied file changed: '+p.name
  continue
 if p.name=='007_response_deadline.sql':require(run("ALTER TYPE gig_status ADD VALUE IF NOT EXISTS 'tentative';"),'legacy enum bridge')
 if p.name=='015_multi_currency.sql':require(run('ALTER TABLE expenses ADD COLUMN IF NOT EXISTS amount_sek NUMERIC(10,2);'),'legacy currency bridge')
 if p.name.startswith('083_'):require(run((root/'supabase/bootstrap/legacy-schema-gap.sql').read_text()),'verified legacy column bridge')
 result=run('BEGIN;\n'+source+"\nINSERT INTO release_test.applied VALUES ('"+p.name+"','"+digest+"');\nCOMMIT;")
 require(result,p.name);print('APPLIED',p.name,flush=True)
print('REPLAY PASSED: isolated cluster port 5433')
