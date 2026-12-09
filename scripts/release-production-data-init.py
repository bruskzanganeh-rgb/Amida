"""Apply candidate migrations only to a local, data-free production schema copy."""
from pathlib import Path
import subprocess,json,hashlib,re,os
from datetime import datetime
ROOT=Path(__file__).resolve().parents[1];PRIVATE=ROOT/'.release-test/production-schema-20261205';R=ROOT.parent/'amida/review'
CONTAINER='supabase_db_amida-release-20261204';PORT='5436';DATA='/tmp/amida_production_data_20261205'
def call(args,body=None):return subprocess.run(['docker','exec','-i','-u','postgres',CONTAINER,*args],input=body,capture_output=True)
def check(r,label):
 if r.returncode:
  p=PRIVATE/(label+'.error.log');p.write_bytes(r.stderr);os.chmod(p,0o600);raise SystemExit('Failed '+label+'; private diagnostic saved')
 return r.stdout
psql=['psql','-X','-qAt','-h','127.0.0.1','-p',PORT,'-U','restore_bootstrap','-d','postgres','-v','ON_ERROR_STOP=1']
def sql(text):return call(psql,text.encode())
if call(['test','-e',DATA]).returncode!=0:
 check(call(['initdb','-D',DATA,'-U','restore_bootstrap','-A','trust','--no-locale']),'init')
 check(call(['pg_ctl','-D',DATA,'-l',DATA+'/server.log','-o',f'-p {PORT} -h 127.0.0.1 -c shared_preload_libraries=pg_cron,pg_net -c cron.database_name=postgres -c cron.launch_active_jobs=off -c pg_net.database_name=restore_net_disabled','start']),'start')
 roles=re.sub(rb'GRANTED BY supabase_admin',b'GRANTED BY restore_bootstrap',(PRIVATE/'roles.sql').read_bytes())
 check(call(psql,roles),'roles')
 check(call(['pg_restore','-h','127.0.0.1','-p',PORT,'-U','restore_bootstrap','-d','postgres','--clean','--if-exists','--exit-on-error'],(PRIVATE/'schema.dump').read_bytes()),'schema-restore')
 check(sql('CREATE SCHEMA release_test; CREATE TABLE release_test.applied(name text PRIMARY KEY,sha256 text NOT NULL);'),'journal')
else:
 # Never reset/recreate an existing instance. Journal is required before resuming.
 assert check(sql("SELECT to_regclass('release_test.applied')"),'existing-journal').strip()==b'release_test.applied','Existing incomplete initialization requires inspection'

print("Initialized isolated pre-migration schema on port5436; no migrations applied")
