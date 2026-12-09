import json,subprocess,uuid,concurrent.futures
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'));uid=a['member']['id'];owner=a['owner']['id']
cmd=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1']
def run(q):
 r=subprocess.run(cmd,input=q,text=True,capture_output=True)
 if r.returncode: raise RuntimeError(r.stderr)
 return r.stdout
# Inject a failing invitation write; catch inside SQL so the transaction can inspect rollback.
q=f"""BEGIN;
UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}';
INSERT INTO public.company_invitations(company_id,invited_by,token) VALUES ('{cid}','{owner}','atomic-failure-test');
CREATE FUNCTION public.release_test_fail_invitation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected invitation write failure'; END; $$;
CREATE TRIGGER release_test_failure BEFORE UPDATE ON public.company_invitations FOR EACH ROW WHEN (OLD.token='atomic-failure-test') EXECUTE FUNCTION public.release_test_fail_invitation();
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','{uid}',true);
DO $$ BEGIN
 PERFORM public.accept_company_invitation('atomic-failure-test');
 RAISE EXCEPTION 'expected failure was not raised';
EXCEPTION WHEN OTHERS THEN
 IF SQLERRM <> 'injected invitation write failure' THEN RAISE; END IF;
END $$;
RESET ROLE;
SELECT 'STATE=' || (SELECT count(*) FROM public.company_members WHERE user_id='{uid}' AND removed_at IS NULL) || ':' || (SELECT count(*) FROM public.company_invitations WHERE token='atomic-failure-test' AND used_by IS NOT NULL);
ROLLBACK;"""
assert 'STATE=0:0' in run(q)
print('PASS: injected write failure leaves membership removed and invitation unused')
try:
 run(f"BEGIN; UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}'; INSERT INTO public.company_invitations(company_id,invited_by,token) VALUES ('{cid}','{owner}','atomic-concurrency-test'); COMMIT;")
 request=f"BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{uid}',true); SELECT 'STATUS=' || (public.accept_company_invitation('atomic-concurrency-test')->>'status'); COMMIT;"
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
  outputs=list(pool.map(run,[request,request]))
 statuses=sorted(next(x for x in out.splitlines() if x.startswith('STATUS=')) for out in outputs)
 assert statuses==['STATUS=200','STATUS=400'],statuses
 state=run(f"SELECT 'STATE=' || (SELECT count(*) FROM public.company_members WHERE user_id='{uid}' AND removed_at IS NULL) || ':' || (SELECT count(*) FROM public.company_invitations WHERE token='atomic-concurrency-test' AND used_by='{uid}');")
 assert 'STATE=1:1' in state
 print('PASS: concurrent acceptance has one success, one rejection, one active membership')
finally:
 run(f"BEGIN; DELETE FROM public.company_invitations WHERE token='atomic-concurrency-test'; UPDATE public.company_members SET removed_at=NULL WHERE user_id='{uid}'; COMMIT;")
(root/'../amida/review/implementation-invitation-atomic-tests-20261204.json').write_text(json.dumps({'local_only':True,'injected_failure_rollback':True,'concurrent_statuses':statuses,'exactly_one_membership':True,'fixtures_cleaned':True},indent=2)+'\n')
