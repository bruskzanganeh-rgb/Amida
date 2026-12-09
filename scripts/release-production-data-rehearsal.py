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

tables=['companies','company_members','clients','gig_types','gigs','gig_dates','invoices','invoice_lines','invoice_gigs','expenses','gig_attachments']
def capture():
 return {t:json.loads(check(sql("SELECT coalesce(json_agg(row_to_json(t)),'[]'::json) FROM public."+t+" t"),'capture').decode()) for t in tables}
before_path=PRIVATE/'synthetic-before.json'
if before_path.exists():before=json.loads(before_path.read_text())
else:
 assert check(sql('SELECT count(*) FROM release_test.applied'),'empty-journal').strip()==b'0'
 before=capture();before_path.write_text(json.dumps(before));os.chmod(before_path,0o600)
files=sorted(p for p in (ROOT/'supabase/migrations').glob('[0-9]*.sql') if int(p.name.split('_')[0])>=83)
passed=[]
for p in files:
 digest=hashlib.sha256(p.read_bytes()).hexdigest();prior=check(sql("SELECT sha256 FROM release_test.applied WHERE name='"+p.name+"'"),'journal-read').decode().strip()
 if prior:assert prior==digest,'Applied migration changed: '+p.name
 else:
  result=sql(p.read_text())
  if result.returncode:
   error=result.stderr.decode(errors='replace');(PRIVATE/'migration-error.log').write_text(error);os.chmod(PRIVATE/'migration-error.log',0o600)
   (R/'implementation-production-data-rehearsal-20261205.json').write_text(json.dumps({'date':datetime.now().astimezone().isoformat(),'status':'failed','failedMigration':p.name,'passed':passed,'productionWrites':False,'customerDataCopied':False,'next':'Inspect failure in isolated port5435; do not apply to production'},indent=2));raise SystemExit('Migration failed in isolated copy: '+p.name)
  check(sql("INSERT INTO release_test.applied VALUES ('"+p.name+"','"+digest+"')"),'journal-write')
 passed.append(p.name)
 print('VERIFIED',p.name,flush=True)

after=capture();results={}
for t,rows in before.items():
 keys=set(rows[0]) if rows else set()
 normalize=lambda rs: sorted(json.dumps({k:r.get(k) for k in keys},sort_keys=True) for r in rs)
 results[t]={'before':len(rows),'after':len(after[t]),'existingValuesPreserved':normalize(rows)==normalize(after[t])}
report={'date':datetime.now().astimezone().isoformat(),'status':'passed' if all(x['existingValuesPreserved'] for x in results.values()) else 'failed','migrations':len(passed),'tables':results,'productionWrites':False,'customerDataCopied':False,'limits':['Synthetic owner/company data only; not exhaustive historical edge cases','File references checked, no storage file copied','New columns excluded from exact legacy-value comparison']}
(R/'implementation-production-data-rehearsal-20261205.json').write_text(json.dumps(report,indent=2))
print(json.dumps(report,indent=2));assert report['status']=='passed'
