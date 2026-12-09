import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
m=a['member']['id'];o=a['owner']['id'];p=a['pro']['id'];f=a['free']['id']
expired=f"UPDATE public.subscriptions SET status='canceled' WHERE user_id='{o}';"
cases=[]
for name,owner,expiry,override,limit in [
 ('personal-expired',False,"now()-interval '1 second'",False,1),
 ('personal-missing',False,'NULL',False,1),
 ('personal-valid',False,"now()+interval '1 day'",False,2),
 ('personal-admin',False,'NULL',True,2),
 ('inherited-expired',True,"now()-interval '1 second'",False,1),
 ('inherited-valid',True,"now()+interval '1 day'",False,3),
 ('inherited-admin',True,'NULL',True,3),
]:
 uid=m if owner else p
 subject=o if owner else p
 setup=f"UPDATE public.subscriptions SET plan='{'team' if owner else 'pro'}',status='active',payment_provider='apple',admin_override={'true' if override else 'false'},current_period_end={expiry} WHERE user_id='{subject}';"
 if owner:setup+=f"UPDATE public.subscriptions SET plan='free',status='active',admin_override=false,payment_provider='stripe' WHERE user_id='{m}';"
 cases.append((name,uid,setup,limit,None))

results=[]
for name,uid,setup,limit,error in cases:
 assertion=(f"BEGIN PERFORM public.consume_invoice_quota(); RAISE EXCEPTION 'Expected denial' USING ERRCODE='P0004'; EXCEPTION WHEN SQLSTATE '{error}' THEN NULL; END;" if error else f"FOR i IN 1..{limit} LOOP PERFORM public.consume_invoice_quota(); END LOOP; BEGIN PERFORM public.consume_invoice_quota(); RAISE EXCEPTION 'Expected limit' USING ERRCODE='P0004'; EXCEPTION WHEN SQLSTATE 'P0001' THEN IF SQLERRM<>'Invoice limit reached' THEN RAISE; END IF; END;")
 sql=f"""BEGIN;
 UPDATE public.platform_config SET value=CASE key WHEN 'free_invoice_limit' THEN '1' WHEN 'pro_invoice_limit' THEN '2' ELSE '3' END WHERE key IN('free_invoice_limit','pro_invoice_limit','team_invoice_limit');
 INSERT INTO public.subscriptions(user_id,company_id,plan,status) SELECT user_id,company_id,'free','active' FROM public.company_members WHERE user_id='{uid}' AND removed_at IS NULL ON CONFLICT(user_id) DO NOTHING;
 {setup}
 DELETE FROM public.usage_tracking WHERE user_id='{uid}';
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ BEGIN {assertion} END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+name)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'case':name,'expectedLimit':limit if not error else None,'expectedDenial':error,'passed':True})
(root/'../amida/review/implementation-apple-expiry-sql-20261205.json').write_text(json.dumps({'localOnly':True,'allChangesRolledBack':True,'cases':results},indent=2)+'\n')
