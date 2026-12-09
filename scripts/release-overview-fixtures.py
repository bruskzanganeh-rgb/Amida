"""Synthetic overview data, dedicated local database only; deterministic IDs."""
import json,uuid,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())['free']
assert a['email']=='release-free@amida.example'
uid=str(uuid.UUID(a['id']));cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/free'))
ids={k:str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-overview/'+k)) for k in ['client','type','accepted','pending','invoice']}
sql=f"""BEGIN;
INSERT INTO clients(id,name,company_id,user_id) VALUES ('{ids['client']}','TEST · City Orchestra','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;
INSERT INTO gig_types(id,name,vat_rate,company_id,user_id) VALUES ('{ids['type']}','Concert',0,'{cid}','{uid}') ON CONFLICT(id) DO NOTHING;
INSERT INTO gigs(id,gig_type_id,client_id,date,fee,fee_base,currency,project_name,status,company_id,user_id) VALUES
 ('{ids['accepted']}','{ids['type']}','{ids['client']}',CURRENT_DATE+1,4800,4800,'SEK','TEST · Evening concert','accepted','{cid}','{uid}'),
 ('{ids['pending']}','{ids['type']}','{ids['client']}',CURRENT_DATE+2,2500,2500,'SEK','TEST · Chamber rehearsal','pending','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;
INSERT INTO gig_dates(gig_id,date) SELECT '{ids['accepted']}',CURRENT_DATE+1 WHERE NOT EXISTS(SELECT 1 FROM gig_dates WHERE gig_id='{ids['accepted']}');
INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,total_base,currency,status,company_id,user_id) VALUES
 ('{ids['invoice']}','{ids['client']}',990041,CURRENT_DATE-15,CURRENT_DATE-1,3000,0,0,3000,3000,'SEK','sent','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;
INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,total_base,currency,status,company_id,user_id) VALUES
 ('{str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-overview/draft-invoice'))}','{ids['client']}',990042,CURRENT_DATE,CURRENT_DATE+30,1500,0,0,1500,1500,'SEK','draft','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;
COMMIT;"""
subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1','-q'],input=sql,text=True,check=True)
print('Created isolated overview fixtures: accepted/pending gigs, one unpaid invoice. No mail or Stripe operations.')
