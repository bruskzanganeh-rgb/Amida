"""Local-only real concurrent transactions: references versus receipt cleanup."""
import subprocess,uuid,time,os,json
from pathlib import Path
cmd=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1','-c']
def run(sql):return subprocess.run(cmd+[sql],capture_output=True,text=True)
def require(sql):
 r=run(sql)
 if r.returncode:raise RuntimeError(r.stderr)
 return r.stdout.strip()
u,e1,e2=str(uuid.uuid4()),str(uuid.uuid4()),str(uuid.uuid4());key='receipts/race-'+u+'.pdf';writer=None
service="SELECT set_config('request.jwt.claims','{\"role\":\"service_role\"}',false); "
try:
 require(f"INSERT INTO auth.users(id,email) VALUES('{u}','retire-{u}@example.invalid'); INSERT INTO expenses(id,date,supplier,amount,user_id,attachment_url) VALUES('{e1}','2026-12-01','Retirement fixture',1,'{u}','{key}'); UPDATE expenses SET attachment_url=NULL WHERE id='{e1}';")
 writer=subprocess.Popen(cmd+[f"BEGIN; INSERT INTO expenses(id,date,supplier,amount,user_id,attachment_url) VALUES('{e2}','2026-12-01','Concurrent reference',1,'{u}','https://test.invalid/storage/v1/object/public/expenses/%72eceipts/race-{u}.pdf'); SELECT pg_sleep(2); COMMIT;"],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,env={**os.environ,'PGAPPNAME':'receipt-race-'+u})
 deadline=time.monotonic()+8
 while require(f"SELECT count(*) FROM pg_stat_activity WHERE application_name='receipt-race-{u}' AND wait_event='PgSleep'")!='1':
  if writer.poll() is not None or time.monotonic()>deadline:raise RuntimeError('Reference writer did not reach verified running state')
  time.sleep(.025)
 started=time.monotonic();result=require(service+f"SELECT begin_receipt_file_retirement('{key}');");elapsed=time.monotonic()-started
 out,err=writer.communicate(timeout=10);assert writer.returncode==0,err
 assert result.splitlines()[-1]=='f',result
 assert elapsed>.5,'Cleanup did not wait for concurrent reference'
 require(f"DELETE FROM expenses WHERE id='{e2}'")
 assert require(service+f"SELECT begin_receipt_file_retirement('{key}');").splitlines()[-1]=='t'
 late=run(f"UPDATE expenses SET attachment_url='https://test.invalid/storage/v1/object/sign/expenses/%72eceipts/race-{u}.pdf?token=test' WHERE id='{e1}'")
 assert late.returncode!=0 and 'Receipt file is being retired' in late.stderr
 assert require(service+f"SELECT finish_receipt_file_retirement('{key}');").splitlines()[-1]=='t'
 assert require(f"SELECT count(*) FROM receipt_file_retirements WHERE expense_id='{e1}' AND removed_at IS NOT NULL")=='1'
 denied=run("SELECT set_config('request.jwt.claims','{\"role\":\"authenticated\"}',false); "+f"SELECT begin_receipt_file_retirement('{key}');")
 assert denied.returncode!=0 and 'Server access required' in denied.stderr
 Path('../amida/review/implementation-receipt-retirement-race-20261204.json').write_text(json.dumps({'localOnly':True,'writerObservedLive':True,'cleanupWaitsForReferenceCommit':True,'encodedSharedReferenceProtected':True,'lateSignedEncodedReferenceRejected':True,'journalCompletionVerified':True,'clientCleanupDenied':True},indent=2)+'\n')
 print('PASS: earlier reference protected; later reference blocked; journal completed')
finally:
 if writer and writer.poll() is None:writer.wait(timeout=10)
 require(f"DELETE FROM expenses WHERE user_id='{u}'; DELETE FROM receipt_file_retirements WHERE user_id='{u}'; DELETE FROM receipt_file_deletions WHERE path='{key}'; DELETE FROM auth.users WHERE id='{u}';")
