"""Local-only concurrent Apple binding test. No Apple calls or real purchases."""
import subprocess, concurrent.futures, json
PSQL='/opt/homebrew/opt/libpq/bin/psql'
DSN='postgresql://postgres:postgres@127.0.0.1:58322/postgres'
A='a1910000-0000-4000-8000-000000000001'
B='a1910000-0000-4000-8000-000000000002'
def sql(source):
 return subprocess.run([PSQL,DSN,'-X','-qAt','-v','ON_ERROR_STOP=1','-c',source],capture_output=True,text=True)
def require(result):
 if result.returncode: raise RuntimeError(result.stderr[:500])
 return result.stdout.strip()
def apply(user,stamp,plan):
 return sql("BEGIN; SET LOCAL request.jwt.claims='{\"role\":\"service_role\"}'; SELECT public.apply_verified_apple_subscription('%s','191991',%d,'{\"plan\":\"%s\",\"status\":\"active\"}'); COMMIT;"%(user,stamp,plan))
# Refuse to touch any fixture left from an earlier run until inspected.
assert require(sql(f"SELECT count(*) FROM auth.users WHERE id IN ('{A}','{B}')"))=='0'
try:
 require(sql(f"BEGIN; INSERT INTO auth.users(id,email) VALUES('{A}','apple-race-one@example.invalid'),('{B}','apple-race-two@example.invalid'); INSERT INTO public.subscriptions(user_id,plan,status) VALUES('{A}','free','active'),('{B}','free','active'); COMMIT;"))
 with concurrent.futures.ThreadPoolExecutor(2) as pool:
  results=list(pool.map(lambda user:apply(user,1000,'pro'),[A,B]))
 assert sum(r.returncode==0 for r in results)==1, 'Expected exactly one successful owner'
 rejected=next(r for r in results if r.returncode)
 assert 'belongs to another account' in rejected.stderr, 'Unexpected failure reason'
 winner=require(sql("SELECT user_id FROM public.subscriptions WHERE apple_transaction_id='191991'"))
 assert winner in [A,B]
 with concurrent.futures.ThreadPoolExecutor(8) as pool:
  results=list(pool.map(lambda stamp:apply(winner,stamp,'team' if stamp==3000 else 'pro'),[2200,1001,2999,2000,3000,1500,2500,1000]))
 for result in results:require(result)
 state=json.loads(require(sql(f"SELECT json_build_object('plan',plan,'stamp',apple_event_signed_at) FROM public.subscriptions WHERE user_id='{winner}'")))
 assert state=={'plan':'team','stamp':3000},state
 print('PASS: competing accounts yield exactly one owner; eight out-of-order concurrent updates retain newest plan')
finally:
 require(sql(f"BEGIN; DELETE FROM public.subscriptions WHERE user_id IN ('{A}','{B}'); DELETE FROM auth.users WHERE id IN ('{A}','{B}') AND email IN ('apple-race-one@example.invalid','apple-race-two@example.invalid'); COMMIT;"))
 assert require(sql(f"SELECT count(*) FROM auth.users WHERE id IN ('{A}','{B}')"))=='0'
 print('PASS: disposable fixtures removed')
