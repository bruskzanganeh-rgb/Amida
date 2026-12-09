import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'))
owner=a['owner']['id'];gid='55555555-0000-0000-0000-000000000097';tid='55555555-0000-0000-0000-000000000098'
fields='client_id gig_type_id position_id date start_date end_date total_days fee travel_expense currency fee_base travel_expense_base exchange_rate venue project_name notes invoice_notes status response_deadline'.split()
cases=[('member','personal',False,False),('free','shared',False,False),('member','shared',True,False),('member','shared',False,True),('owner','personal',True,False)]
results=[]
for actor,visibility,allowed,removed in cases:
 uid=a[actor]['id'];payload=json.dumps({'gig_type_id':tid,'date':'2026-12-10','status':'accepted','currency':'SEK','venue':'Changed','fee':100})
 sql=f"""BEGIN;
GRANT UPDATE ({','.join(fields)}) ON public.gigs TO authenticated;
GRANT SELECT,INSERT,DELETE ON public.gig_dates TO authenticated;
INSERT INTO public.gig_types(id,name,vat_rate,company_id,user_id) VALUES ('{tid}','Atomic access test',0,'{cid}','{owner}');
INSERT INTO public.gigs(id,gig_type_id,date,fee,company_id,user_id,venue) VALUES ('{gid}','{tid}','2026-12-10',100,'{cid}','{owner}','Original');
INSERT INTO public.gig_dates(gig_id,date) VALUES ('{gid}','2026-12-10');
UPDATE public.companies SET gig_visibility='{visibility}' WHERE id='{cid}';
{f"UPDATE public.company_members SET removed_at=now() WHERE user_id='{uid}';" if removed else ''}
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','{uid}',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
DO $$ BEGIN
 BEGIN
 PERFORM public.save_gig_with_dates('{gid}','{payload}','[{{"date":"2026-12-12"}}]');
 {'' if allowed else "RAISE EXCEPTION 'Unauthorized save accepted';"}
 EXCEPTION WHEN insufficient_privilege THEN
 {'RAISE;' if allowed else 'NULL;'}
 END;
END $$;
RESET ROLE;
DO $$ BEGIN
 IF (SELECT venue FROM public.gigs WHERE id='{gid}') <> '{'Changed' if allowed else 'Original'}' THEN RAISE EXCEPTION 'Unexpected parent change'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.gig_dates WHERE gig_id='{gid}' AND date='{'2026-12-12' if allowed else '2026-12-10'}') THEN RAISE EXCEPTION 'Unexpected date change'; END IF;
END $$;
ROLLBACK;
"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 name=f'{actor}/{visibility}/removed={removed}'
 print(('PASS ' if r.returncode==0 else 'FAIL ')+name)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'case':name,'allowed':allowed,'passed':True})
(root/'../amida/review/implementation-gig-save-access-20261204.json').write_text(json.dumps({'local_only':True,'rolled_back':True,'cases':results},indent=2)+'\n')
