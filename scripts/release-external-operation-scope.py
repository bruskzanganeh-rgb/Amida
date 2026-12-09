"""Local-only regression: membership changes while operation waits for its lock."""
import subprocess, uuid, time, os, json
from pathlib import Path
cmd=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
def run(sql): return subprocess.run(cmd+['-c',sql],capture_output=True,text=True)
def require(sql):
 r=run(sql)
 if r.returncode: raise RuntimeError(r.stderr)
 return r.stdout.strip()
u,c=str(uuid.uuid4()),str(uuid.uuid4())
locker=operation=None
try:
 require(f"INSERT INTO auth.users(id,email) VALUES('{u}','scope-{u}@example.invalid'); INSERT INTO companies(id,company_name) VALUES('{c}','Operation scope regression');")
 locker=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
 locker.stdin.write(f"BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('user:{u}',138));\n\\echo LOCKED\n");locker.stdin.flush()
 while locker.stdout.readline().strip()!='LOCKED':
  if locker.poll() is not None: raise RuntimeError('Lock holder exited')
 app='amida-external-scope-'+u
 operation=subprocess.Popen(cmd+['-c',f"SELECT set_config('request.jwt.claims','{{\"role\":\"service_role\"}}',false); SELECT begin_account_external_operation('{u}','storage');"],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'PGAPPNAME':app})
 deadline=time.monotonic()+8
 while require(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='{app}' AND wait_event='advisory'")!='1':
  if operation.poll() is not None or time.monotonic()>deadline: raise RuntimeError('Operation did not reach verified lock wait')
  time.sleep(.025)
 locker.stdin.write(f"INSERT INTO company_members(company_id,user_id,role) VALUES('{c}','{u}','owner'); COMMIT;\n\\q\n");locker.stdin.flush()
 locker.wait(timeout=10)
 out,err=operation.communicate(timeout=10)
 assert operation.returncode!=0 and 'Company membership changed' in err,err
 assert require(f"SELECT count(*) FROM account_external_operations WHERE user_id='{u}'")=='0'
 require(f"SELECT set_config('request.jwt.claims','{{\"role\":\"service_role\"}}',false); SELECT begin_account_external_operation('{u}','storage');")
 assert require(f"SELECT count(*) FROM account_external_operations WHERE user_id='{u}' AND company_id='{c}'")=='1'
 require(f"UPDATE company_members SET removed_at=now() WHERE user_id='{u}';")
 blocked=run(f"SELECT set_config('request.jwt.claims','{{\"role\":\"service_role\"}}',false); SELECT begin_account_external_operation('{u}','storage');")
 assert blocked.returncode!=0 and 'Account unavailable' in blocked.stderr
 report={'localOnly':True,'operationObservedWaiting':True,'membershipRaceRejectedBeforeJournalInsert':True,'retryUsesCurrentCompany':True,'removedMemberRejected':True}
 Path('../amida/review/implementation-external-operation-scope-20261204.json').write_text(json.dumps(report,indent=2)+'\n')
 print('PASS: membership race rejected, retry scoped correctly, removed member rejected')
finally:
 if locker and locker.poll() is None: locker.stdin.close();locker.wait(timeout=10)
 if operation and operation.poll() is None: operation.wait(timeout=10)
 require(f"DELETE FROM account_external_operations WHERE user_id='{u}'; DELETE FROM company_members WHERE user_id='{u}'; DELETE FROM companies WHERE id='{c}'; DELETE FROM auth.users WHERE id='{u}';")
