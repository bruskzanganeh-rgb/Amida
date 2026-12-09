import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
m=a['member']['id'];o=a['owner']['id'];p=a['pro']['id'];f=a['free']['id']
expired=f"UPDATE public.subscriptions SET status='canceled' WHERE user_id='{o}';"
cases=[
 ('expired-owner-legacy-member',m,expired+f"UPDATE public.subscriptions SET plan='team',status='active',stripe_subscription_id=NULL,admin_override=false,payment_provider='stripe' WHERE user_id='{m}';",1,None),
 ('expired-owner-personal-pro',m,expired+f"UPDATE public.subscriptions SET plan='pro',status='active' WHERE user_id='{m}';",2,None),
 ('expired-personal-pro',p,f"UPDATE public.subscriptions SET status='canceled' WHERE user_id='{p}';",1,None),
 ('member-admin-team-override',m,expired+f"UPDATE public.subscriptions SET plan='team',status='active',stripe_subscription_id=NULL,admin_override=true WHERE user_id='{m}';",3,None),
 ('removed-member',m,f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{m}';",0,'P0002'),
 ('missing-limit',f,"DELETE FROM public.platform_config WHERE key='free_invoice_limit';",0,'22023'),
 ('invalid-limit',f,"UPDATE public.platform_config SET value='invalid' WHERE key='free_invoice_limit';",0,'22023')]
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
(root/'../amida/review/implementation-invoice-quota-edges-20261204.json').write_text(json.dumps({'localOnly':True,'allChangesRolledBack':True,'cases':results},indent=2)+'\n')
