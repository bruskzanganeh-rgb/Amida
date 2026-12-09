import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
uid=str(uuid.uuid4());cid=str(uuid.uuid4());owner=str(uuid.uuid4())
payload={'full_name':'TEST Musician','locale':'en','company_info':{'company_name':'TEST atomic company','base_currency':'EUR','country_code':'DE'},'category_ids':[],'gig_types':[{'name':'TEST atomic type','vat_rate':12,'color':'#173942'}],'positions':[{'name':'TEST atomic role','sort_order':1}]}
p=json.dumps(payload).replace("'","''")
base=f"BEGIN; INSERT INTO auth.users(id,email) VALUES('{uid}','atomic-{uid}@example.invalid'); SELECT set_config('request.jwt.claims','{{\"role\":\"service_role\"}}',true); CREATE TEMP TABLE company_baseline AS SELECT count(*) n FROM public.companies;"
call=f"SELECT public.complete_onboarding('{uid}','{p}'::jsonb);"
state=f"""SELECT 'STATE='||(SELECT count(*) FROM public.company_members WHERE user_id='{uid}')||':'||(SELECT count(*) FROM public.company_settings WHERE user_id='{uid}' AND onboarding_completed)||':'||(SELECT count(*) FROM public.gig_types WHERE user_id='{uid}')||':'||(SELECT count(*) FROM public.positions WHERE user_id='{uid}')||':'||(SELECT count(*) FROM public.onboarding_completions WHERE user_id='{uid}');"""
cases=[('first completion and retry',call+call,'STATE=1:1:1:1:1')]
for table in ['company_settings','gig_types','positions','subscriptions','onboarding_completions']:
 body=f"""CREATE FUNCTION public.release_onboarding_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected'; END; $$;
 CREATE TRIGGER release_onboarding_fail BEFORE INSERT ON public.{table} FOR EACH ROW EXECUTE FUNCTION public.release_onboarding_fail();
 DO $$ BEGIN PERFORM public.complete_onboarding('{uid}','{p}'::jsonb); RAISE EXCEPTION 'expected failure missing'; EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'injected' THEN RAISE; END IF; END; $$;
 DO $$ BEGIN IF (SELECT count(*) FROM public.companies)<>(SELECT n FROM company_baseline) THEN RAISE EXCEPTION 'orphan company'; END IF; END; $$;"""
 cases.append((f'{table} failure rolls back whole completion',body,'STATE=0:0:0:0:0'))
invalid=dict(payload,category_ids=[str(uuid.uuid4())]);bad=json.dumps(invalid)
cases.append(('invalid category rolls back',f"DO $$ BEGIN PERFORM public.complete_onboarding('{uid}','{bad}'::jsonb); RAISE EXCEPTION 'missing FK rejection'; EXCEPTION WHEN foreign_key_violation THEN NULL; END; $$;",'STATE=0:0:0:0:0'))
cases.append(('paid plan preserved',f"INSERT INTO public.subscriptions(user_id,plan,status) VALUES('{uid}','pro','active');"+call+f"DO $$ BEGIN IF (SELECT plan FROM public.subscriptions WHERE user_id='{uid}')<>'pro' THEN RAISE EXCEPTION 'plan changed'; END IF; END; $$;",'STATE=1:1:1:1:1'))
member=f"INSERT INTO auth.users(id,email) VALUES('{owner}','owner-{owner}@example.invalid'); INSERT INTO public.companies(id,company_name) VALUES('{cid}','Keep company'); INSERT INTO public.company_members(company_id,user_id,role) VALUES('{cid}','{owner}','owner'),('{cid}','{uid}','member');"
cases.append(('member cannot change company or shared registers',member+call+f"DO $$ BEGIN IF (SELECT company_name FROM public.companies WHERE id='{cid}')<>'Keep company' THEN RAISE EXCEPTION 'member changed company'; END IF; END; $$;",'STATE=1:1:0:0:1'))
cases.append(('non-service role denied',f"SELECT set_config('request.jwt.claims','{{\"role\":\"authenticated\"}}',true); DO $$ BEGIN PERFORM public.complete_onboarding('{uid}','{p}'::jsonb); RAISE EXCEPTION 'missing access rejection'; EXCEPTION WHEN insufficient_privilege THEN NULL; END; $$;",'STATE=0:0:0:0:0'))
results=[]
for name,body,expected in cases:
 result=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=base+body+state+'ROLLBACK;',text=True,capture_output=True)
 if result.returncode or expected not in result.stdout:
  print('FAIL',name,result.stderr,result.stdout);raise SystemExit(1)
 print('PASS',name);results.append({'case':name,'passed':True})
(root/'../amida/review/implementation-onboarding-atomic-20261204.json').write_text(json.dumps({'localOnly':True,'allFixturesRolledBack':True,'cases':results,'remaining':['HTTP integration and concurrent retries','Initial read boundary and actual browser completion']},indent=2)+'\n')
