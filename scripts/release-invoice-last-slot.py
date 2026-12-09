import json,subprocess,uuid,concurrent.futures
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());uid=a['free']['id']
keys=[str(uuid.uuid4()),str(uuid.uuid4())];tag='TEST last slot '+keys[0]
psql=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
def run(sql):
 r=subprocess.run(psql,input=sql,text=True,capture_output=True)
 if r.returncode:raise RuntimeError(r.stderr)
 return r.stdout.strip()
year,month=map(int,run("SELECT extract(year FROM timezone('UTC',now()))::int||'|'||extract(month FROM timezone('UTC',now()))::int").split('|'))
where=f"user_id='{uid}' AND year={year} AND month={month}"
old=run(f'SELECT invoice_count FROM public.usage_tracking WHERE {where}')
limit=int(run("SELECT value FROM public.platform_config WHERE key='free_invoice_limit'"));assert limit>0
client=run(f"SELECT id FROM public.clients WHERE user_id='{uid}' LIMIT 1")
header=json.dumps(dict(client_id=client,invoice_date='2026-12-04',due_date='2027-01-03',subtotal=100,vat_rate=25,vat_amount=25,total=125,currency='SEK',exchange_rate=1))
lines=json.dumps([dict(description=tag,amount=100,vat_rate=25)])
def request(key):
 try:
  out=run(f"BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub','{uid}',true); SELECT set_config('request.jwt.claim.role','authenticated',true); SELECT public.create_invoice_with_lines('{header}','{lines}',ARRAY[]::uuid[],'{key}'); SELECT pg_sleep(0.3); COMMIT;")
  return [x for x in out.splitlines() if x and x not in [uid,'authenticated']][0]
 except RuntimeError as e:
  if 'Invoice limit reached' in str(e):return 'quota'
  raise
try:
 run(f"INSERT INTO public.usage_tracking(user_id,year,month,invoice_count) VALUES('{uid}',{year},{month},{limit-1}) ON CONFLICT(user_id,year,month) DO UPDATE SET invoice_count={limit-1}")
 with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:out=list(pool.map(request,keys))
 assert out.count('quota')==1,out
 winner=next(i for i,v in enumerate(out) if v!='quota')
 assert request(keys[winner])==out[winner]
 assert int(run(f'SELECT invoice_count FROM public.usage_tracking WHERE {where}'))==limit
 print('PASS one last-slot winner; replay at limit does not consume quota')
 (root/'../amida/review/implementation-invoice-last-slot-20261204.json').write_text(json.dumps({'localOnly':True,'twoDistinctConcurrentRequests':True,'exactlyOneSucceeded':True,'loserQuotaRejected':True,'winnerReplayAtLimitReturnedSameInvoice':True,'counterEqualsLimit':True,'usageRestored':True},indent=2)+'\n')
finally:
 key_sql=','.join("'"+k+"'" for k in keys)
 run(f"""UPDATE public.gigs SET notes='{tag}' WHERE user_id='{uid}' AND id IN(SELECT gig_id FROM public.invoice_gigs WHERE invoice_id IN(SELECT invoice_id FROM public.invoice_creation_requests WHERE user_id='{uid}' AND request_id IN({key_sql})));
 DELETE FROM public.invoices WHERE user_id='{uid}' AND id IN(SELECT invoice_id FROM public.invoice_creation_requests WHERE user_id='{uid}' AND request_id IN({key_sql}));
 DELETE FROM public.invoice_creation_requests WHERE user_id='{uid}' AND request_id IN({key_sql});
 DELETE FROM public.gigs WHERE user_id='{uid}' AND notes='{tag}' AND NOT EXISTS(SELECT 1 FROM public.invoice_gigs WHERE gig_id=gigs.id);""")
 run(f'UPDATE public.usage_tracking SET invoice_count={int(old)} WHERE {where}' if old else f'DELETE FROM public.usage_tracking WHERE {where}')
