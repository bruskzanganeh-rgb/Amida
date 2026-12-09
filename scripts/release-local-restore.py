"""Restore only the local test database into a new isolated PostgreSQL cluster."""
from pathlib import Path
import subprocess,json,hashlib,os,re
from datetime import datetime
ROOT=Path(__file__).resolve().parents[1]
CONTAINER='supabase_db_amida-release-20261204'
PORT='5434'; DATA='/tmp/amida_restore_audit_20261205_v2'
OUT=ROOT/'.release-test/restore-audit-20261205';OUT.mkdir(mode=0o700,exist_ok=True)
def docker(args,body=None):
 return subprocess.run(['docker','exec','-i','-u','postgres',CONTAINER,*args],input=body,capture_output=True)
def check(r,label):
 if r.returncode:
  (OUT/(label+'.error.log')).write_bytes(r.stderr);os.chmod(OUT/(label+'.error.log'),0o600)
  raise SystemExit('Failed '+label+'; private diagnostic saved')
 return r.stdout
assert PORT=='5434' and DATA.startswith('/tmp/amida_restore_audit_')
# Refuse to replace any existing cluster.
if docker(['test','-e',DATA]).returncode==0:raise SystemExit('Restore cluster already exists; inspect it rather than reset')
archive=check(docker(['pg_dump','-h','127.0.0.1','-p','5432','-U','postgres','-Fc','postgres']),'dump')
(OUT/'database.dump').write_bytes(archive);os.chmod(OUT/'database.dump',0o600)
roles=check(docker(['pg_dumpall','-h','127.0.0.1','-p','5432','-U','postgres','--roles-only','--no-role-passwords']),'roles')
# Local bootstrap issues equivalent memberships; original grantor identity is not reproduced.
roles=re.sub(rb'GRANTED BY supabase_admin',b'GRANTED BY restore_bootstrap',roles)
(OUT/'roles.sql').write_bytes(roles);os.chmod(OUT/'roles.sql',0o600)
check(docker(['initdb','-D',DATA,'-U','restore_bootstrap','-A','trust','--no-locale']),'init')
check(docker(['pg_ctl','-D',DATA,'-l',DATA+'/server.log','-o',f'-p {PORT} -h 127.0.0.1 -c shared_preload_libraries=pg_cron,pg_net -c cron.database_name=postgres -c cron.launch_active_jobs=off -c pg_net.database_name=restore_net_disabled','start']),'start')
check(docker(['psql','-X','-q','-h','127.0.0.1','-p',PORT,'-U','restore_bootstrap','-d','postgres','-v','ON_ERROR_STOP=1'],roles),'restore-roles')
check(docker(['pg_restore','-h','127.0.0.1','-p',PORT,'-U','restore_bootstrap','-d','postgres','--clean','--if-exists','--exit-on-error'],archive),'restore-database')
print('Local database archive restored into isolated port5434; comparison pending',flush=True)
(OUT/'restore.json').write_text(json.dumps({'date':datetime.now().astimezone().isoformat(),'source':'local-test-port5432','destination':'isolated-container-port5434','archiveSha256':hashlib.sha256(archive).hexdigest(),'archiveBytes':len(archive),'cronDisabled':True,'productionTouched':False},indent=2))
