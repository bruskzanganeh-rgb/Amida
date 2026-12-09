import subprocess,uuid,time,os,json
from pathlib import Path
cmd=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c']
def run(sql):return subprocess.run(cmd+[sql],capture_output=True,text=True)
def require(sql):
 r=run(sql)
 if r.returncode:raise RuntimeError(r.stderr)
 return r.stdout.strip()
user=str(uuid.uuid4());writer=None
try:
 require(f"INSERT INTO auth.users(id,email) VALUES('{user}','freeze-race-{user}@example.invalid'); INSERT INTO company_settings(user_id,company_name,org_number,address,email,phone,bank_account,base_currency,onboarding_completed) VALUES('{user}','Before','','','test@example.invalid','','','SEK',true);")
 writer=subprocess.Popen(cmd+[f"BEGIN; UPDATE company_settings SET company_name='In-flight save' WHERE user_id='{user}'; SELECT pg_sleep(2); COMMIT;"],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'PGAPPNAME':'amida-freeze-race-'+user})
 deadline=time.monotonic()+8
 while True:
  sleeping=require(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='amida-freeze-race-{user}' AND wait_event='PgSleep'")
  if sleeping=='1':break
  if writer.poll() is not None or time.monotonic()>deadline:raise RuntimeError('Writer did not reach verified in-flight state')
  time.sleep(.025)
 started=time.monotonic()
 require(f"BEGIN; SELECT set_config('request.jwt.claims','{{\"role\":\"service_role\"}}',true); SELECT freeze_account_deletion('{user}',(claim_account_deletion('{user}')->>'lease_token')::uuid); COMMIT;")
 elapsed=time.monotonic()-started
 out,err=writer.communicate(timeout=10);assert writer.returncode==0,err
 assert elapsed>.5,'Freeze did not wait for the in-flight write'
 assert require(f"SELECT company_name FROM company_settings WHERE user_id='{user}'")=='In-flight save'
 blocked=run(f"UPDATE company_settings SET company_name='Too late' WHERE user_id='{user}'")
 assert blocked.returncode!=0 and 'Account deletion is in progress' in blocked.stderr
 report={'localOnly':True,'writerObservedLive':True,'freezeWaitedForWrite':True,'inFlightSavePreserved':True,'subsequentWriteBlocked':True,'cleanup':True}
 print('PASS in-flight write completes before freeze; subsequent write rejected')
 Path('../amida/review/implementation-account-deletion-concurrency-20261204.json').write_text(json.dumps(report,indent=2)+'\n')
finally:
 if writer and writer.poll() is None:writer.wait(timeout=10)
 require(f"BEGIN; DELETE FROM account_deletion_progress WHERE user_id='{user}'; DELETE FROM company_settings WHERE user_id='{user}'; DELETE FROM auth.users WHERE id='{user}'; COMMIT;")
