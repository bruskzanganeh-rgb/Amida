import subprocess,uuid,concurrent.futures,json
from pathlib import Path
psql=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c']
def run(sql):return subprocess.run(psql+[sql],text=True,capture_output=True)
admin=str(uuid.uuid4());email='guard-'+str(uuid.uuid4())+'@example.invalid'
def required(sql):
 r=run(sql)
 if r.returncode:raise RuntimeError(r.stderr)
 return r.stdout.strip()
try:
 required(f"INSERT INTO auth.users(id,email) VALUES('{admin}','admin-{email}'); INSERT INTO admin_users(user_id) VALUES('{admin}');")
 def attempt(_):
  request=str(uuid.uuid4())
  return run(f"BEGIN; SET LOCAL ROLE service_role; SELECT register_admin_setup_request('{request}','{admin}','{email}','','{admin}','create'); SELECT pg_sleep(0.1); COMMIT;")
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:results=list(pool.map(attempt,range(2)))
 assert sum(r.returncode==0 for r in results)==1
 assert 'already exists' in next(r.stderr for r in results if r.returncode)
 assert required(f"SELECT count(*) FROM admin_setup_requests WHERE email='{email}'")=='1'
 assert required(f"SET ROLE service_role; SELECT count(*) FROM admin_setup_recovery('{admin}') WHERE user_id IS NULL")=='1'
 print('PASS concurrent registration: one accepted, one rejected; unresolved request remains visible')
 Path('../amida/review/implementation-admin-setup-concurrency-20261204.json').write_text(json.dumps({'localOnly':True,'concurrentAttempts':2,'accepted':1,'rejected':1,'unconfirmedIdentityVisible':True,'cleanup':True,'remaining':['Safe explicit resolution of definitively failed auth requests is still required; no automatic replay of ambiguous external calls.']},indent=2)+'\n')
finally:
 required(f"DELETE FROM admin_setup_requests WHERE admin_id='{admin}'; DELETE FROM admin_users WHERE user_id='{admin}'; DELETE FROM auth.users WHERE id='{admin}';")
