import json, subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
fields='client_id gig_type_id position_id date start_date end_date total_days fee travel_expense currency fee_base travel_expense_base exchange_rate venue project_name notes invoice_notes status response_deadline'.split()
results=[]
for role in ['free','owner','member']:
 uid=a[role]['id']
 sql=f"""BEGIN;
 -- Grants here exist only inside this rolled-back test transaction.
 GRANT UPDATE ({','.join(fields)}) ON public.gigs TO authenticated;
 GRANT SELECT,INSERT,DELETE ON public.gig_dates TO authenticated;
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE g public.gigs; before_dates jsonb; after_dates jsonb; result uuid;
 BEGIN
 SELECT * INTO STRICT g FROM public.gigs WHERE user_id='{uid}' AND status <> 'draft' LIMIT 1;
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.date),'[]') INTO before_dates FROM public.gig_dates d WHERE gig_id=g.id;
 BEGIN
 PERFORM public.save_gig_with_dates(g.id,to_jsonb(g)||'{{"venue":"MUST ROLLBACK"}}', '[{{"date":"invalid-date"}}]');
 RAISE EXCEPTION 'Expected invalid date rejection';
 EXCEPTION WHEN invalid_datetime_format THEN NULL;
 END;
 IF (SELECT venue FROM public.gigs WHERE id=g.id) IS DISTINCT FROM g.venue THEN RAISE EXCEPTION 'Parent changed after failure'; END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(d) ORDER BY d.date),'[]') INTO after_dates FROM public.gig_dates d WHERE gig_id=g.id;
 IF before_dates IS DISTINCT FROM after_dates THEN RAISE EXCEPTION 'Dates lost after failure'; END IF;
 result := public.save_gig_with_dates(g.id,to_jsonb(g)||'{{"venue":"Common hall"}}', '[{{"date":"2026-12-10","schedule_text":"9-12"}},{{"date":"2026-12-12","venue":"Other hall"}}]');
 IF result <> g.id OR (SELECT count(*) FROM public.gig_dates WHERE gig_id=g.id) <> 2 THEN RAISE EXCEPTION 'Valid save failed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.gig_dates WHERE gig_id=g.id AND venue='Other hall') THEN RAISE EXCEPTION 'Override lost'; END IF;
 END $$;
 ROLLBACK;
 """
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode: print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'rollback_parent_and_dates':True,'valid_two_dates_and_override':True})
(root/'../amida/review/implementation-gig-atomic-20261204.json').write_text(json.dumps({'local_only':True,'test_changes_rolled_back':True,'cases':results,'remaining':['Browser save/reopen','Negative identity/visibility cases','Persistent local grants for browser','Attachment failure handling']},indent=2)+'\n')
