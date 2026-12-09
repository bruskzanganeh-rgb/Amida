import json,subprocess,uuid
from pathlib import Path
root=Path(__file__).resolve().parents[1];a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
owner=a['owner']['id'];member=a['member']['id'];cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'))
typeid='22222222-0000-0000-0000-000000000001';gig='22222222-0000-0000-0000-000000000002'
results=[]
for mode, viewer in [('personal','owner'),('personal','member'),('shared','member'),('shared','free')]:
 actor=a[viewer]['id']
 sql=f"""BEGIN;
INSERT INTO public.gig_types(id,name,vat_rate,company_id,user_id) VALUES ('{typeid}','Visibility test',0,'{cid}','{owner}');
INSERT INTO public.gigs(id,gig_type_id,date,fee,company_id,user_id) VALUES ('{gig}','{typeid}','2026-12-10',100,'{cid}','{owner}');
INSERT INTO public.gig_dates(gig_id,date) VALUES ('{gig}','2026-12-10');
INSERT INTO public.gig_attachments(gig_id,file_name,file_path,company_id,user_id) VALUES ('{gig}','test.pdf','release-visibility/test.pdf','{cid}','{owner}');
INSERT INTO storage.objects(bucket_id,name) VALUES ('gig-attachments','release-visibility/test.pdf');
INSERT INTO public.clients(id,name,company_id,user_id) VALUES ('22222222-0000-0000-0000-000000000003','Test client','{cid}','{owner}');
INSERT INTO public.invoices(client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,company_id,user_id) VALUES ('22222222-0000-0000-0000-000000000003',990001,'2026-12-10','2027-01-10',100,0,0,100,'{cid}','{owner}');
UPDATE public.companies SET gig_visibility='{mode}' WHERE id='{cid}';
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','{actor}',true);
SELECT 'RESULT=' || (SELECT count(*) FROM public.gigs WHERE id='{gig}') || ':' || (SELECT count(*) FROM public.gig_dates WHERE gig_id='{gig}') || ':' || (SELECT count(*) FROM public.gig_attachments WHERE gig_id='{gig}') || ':' || (SELECT count(*) FROM storage.objects WHERE bucket_id='gig-attachments' AND name='release-visibility/test.pdf') || ':' || (SELECT count(*) FROM public.invoices WHERE company_id='{cid}' AND invoice_number=990001);
WITH changed AS (UPDATE public.gigs SET project_name='Verified permitted edit' WHERE id='{gig}' RETURNING id) SELECT 'UPDATED='||count(*) FROM changed;
WITH changed AS (DELETE FROM public.gig_dates WHERE gig_id='{gig}' RETURNING id) SELECT 'DATES_DELETED='||count(*) FROM changed;
ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-AtX','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 expected='RESULT=0:0:0:0:0' if viewer=='free' else ('RESULT=0:0:0:0:1' if mode=='personal' and viewer!='owner' else 'RESULT=1:1:1:1:1')
 visible=0 if viewer=='free' or (mode=='personal' and viewer!='owner') else 1
 ok=r.returncode==0 and expected in r.stdout and f'UPDATED={visible}' in r.stdout and f'DATES_DELETED={visible}' in r.stdout
 print(mode, viewer, 'PASS' if ok else 'FAIL',next((l for l in r.stdout.splitlines() if l.startswith('RESULT=')),r.stderr))
 results.append({'mode':mode,'viewer':viewer,'passed':ok,'expected':expected,'expected_updated_gigs':visible,'expected_deleted_dates':visible,'no_test_grants':True})
(root/'../amida/review/implementation-visibility-tests-20261204.json').write_text(json.dumps({'local_only':True,'transaction_rollback':True,'cases':results},indent=2)+'\n')
if not all(t['passed'] for t in results): raise SystemExit(1)
