import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
results=[]
for role,limit in [('free',1),('pro',2),('owner',3),('member',3)]:
 uid=a[role]['id']
 sql=f"""BEGIN;
 UPDATE public.platform_config SET value=CASE key WHEN 'free_invoice_limit' THEN '1' WHEN 'pro_invoice_limit' THEN '2' ELSE '3' END WHERE key IN ('free_invoice_limit','pro_invoice_limit','team_invoice_limit');
 INSERT INTO public.usage_tracking(user_id,year,month,invoice_count) VALUES('{uid}',extract(year FROM timezone('UTC',now()))::int,extract(month FROM timezone('UTC',now()))::int,0)
 ON CONFLICT(user_id,year,month) DO UPDATE SET invoice_count=0;
 GRANT SELECT,UPDATE ON public.usage_tracking TO authenticated;
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE count_now int; changed int; BEGIN
 FOR i IN 1..{limit} LOOP PERFORM public.consume_invoice_quota(); END LOOP;
 BEGIN
 PERFORM public.consume_invoice_quota();
 RAISE EXCEPTION 'Quota exceeded without rejection' USING ERRCODE='P0004';
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
  IF SQLERRM<>'Invoice limit reached' THEN RAISE; END IF;
 END;
 SELECT invoice_count INTO count_now FROM public.usage_tracking WHERE user_id='{uid}' AND year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()));
 IF count_now<>{limit} THEN RAISE EXCEPTION 'Wrong effective plan limit or counter'; END IF;
 UPDATE public.usage_tracking SET invoice_count=0 WHERE user_id='{uid}';
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>0 THEN RAISE EXCEPTION 'Browser can reset own usage'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'effectiveLimit':limit,'excessRejected':True,'counterNotExceeded':True,'browserResetDenied':True})
(root/'../amida/review/implementation-invoice-quota-20261204.json').write_text(json.dumps({'localOnly':True,'testConfigAndUsageRolledBack':True,'cases':results,'remaining':['Concurrent last-slot test','Quota rollback after line failure','Parity: removed member and expired owner, legacy team, invalid config','Other creation/import entry points and usage increment endpoint still need reconciliation before release']},indent=2)+'\n')
