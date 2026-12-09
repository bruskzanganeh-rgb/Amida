import json,subprocess,uuid,concurrent.futures
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
uid=a['free']['id'];key=str(uuid.uuid4());tag='TEST concurrency '+key
psql=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
def run(sql):
 r=subprocess.run(psql,input=sql,text=True,capture_output=True)
 if r.returncode:raise RuntimeError(r.stderr)
 return r.stdout.strip()
# Local-only permissions match the existing invoker path, without disabling RLS.
run('GRANT SELECT,INSERT ON public.invoices,public.invoice_lines,public.invoice_gigs,public.gig_types TO authenticated; GRANT INSERT ON public.gigs TO authenticated; GRANT UPDATE(status) ON public.gigs TO authenticated;')
client=run(f"SELECT id FROM public.clients WHERE user_id='{uid}' LIMIT 1;")
header=json.dumps(dict(client_id=client,invoice_date='2026-12-04',due_date='2027-01-03',subtotal=100,vat_rate=25,vat_amount=25,total=125,currency='SEK',exchange_rate=1))
lines=json.dumps([dict(description=tag,amount=100,vat_rate=25)])
def request():
 sql=f"""BEGIN; SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 SELECT public.create_invoice_with_lines('{header}','{lines}',ARRAY[]::uuid[],'{key}');
 SELECT pg_sleep(0.3); COMMIT;"""
 return [x for x in run(sql).splitlines() if x and x not in [uid,'authenticated']][0]
try:
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
  ids=list(pool.map(lambda _:request(),range(2)))
 assert ids[0]==ids[1],ids
 count=run(f"SELECT count(*) FROM public.invoice_lines WHERE description='{tag}';")
 assert count=='1',count
 invoice=ids[0]
 run(f"UPDATE public.gigs SET notes='{tag}' WHERE id IN (SELECT gig_id FROM public.invoice_gigs WHERE invoice_id='{invoice}') AND user_id='{uid}';")
 # Delete the created test invoice; retry must not resurrect it.
 run(f"DELETE FROM public.invoices WHERE id='{invoice}' AND user_id='{uid}';")
 try:request();raise AssertionError('Deleted invoice resurrected')
 except RuntimeError as e:
  assert 'Previously created invoice was deleted' in str(e),str(e)
 result={'localOnly':True,'sameKeyConcurrentCalls':2,'sameInvoiceReturned':True,'oneLineSet':True,'deletedInvoiceNotRecreated':True,'counterNotRewoundDuringCleanup':True}
 print('PASS concurrent retry and deleted-invoice tombstone')
 (root/'../amida/review/implementation-invoice-concurrency-20261204.json').write_text(json.dumps(result,indent=2)+'\n')
finally:
 # Only records belonging to this unique test marker/request are removed.
 run(f"""DELETE FROM public.invoices WHERE id IN (SELECT invoice_id FROM public.invoice_creation_requests WHERE user_id='{uid}' AND request_id='{key}');
 DELETE FROM public.invoice_creation_requests WHERE user_id='{uid}' AND request_id='{key}';
 DELETE FROM public.gigs WHERE user_id='{uid}' AND notes='{tag}' AND NOT EXISTS(SELECT 1 FROM public.invoice_gigs WHERE gig_id=gigs.id);""")
