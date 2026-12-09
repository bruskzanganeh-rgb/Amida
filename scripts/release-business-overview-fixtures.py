"""Synthetic Business overview fixtures, local database only."""
import json,uuid,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
cid=str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-local/business'))
sql=['BEGIN;']
for role in ['owner','member']:
 assert a[role]['email']==f'release-{role}@amida.example'
 uid=str(uuid.UUID(a[role]['id']))
 ids={k:str(uuid.uuid5(uuid.NAMESPACE_URL,'amida-release-business-overview/'+role+'/'+k)) for k in ['client','type','gig','invoice']}
 sql.append(f"INSERT INTO clients(id,name,company_id,user_id) VALUES ('{ids['client']}','TEST Business {role} client','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;")
 sql.append(f"INSERT INTO gig_types(id,name,vat_rate,company_id,user_id) VALUES ('{ids['type']}','Concert',0,'{cid}','{uid}') ON CONFLICT(id) DO NOTHING;")
 sql.append(f"INSERT INTO gigs(id,gig_type_id,client_id,date,fee,fee_base,currency,project_name,status,company_id,user_id) VALUES ('{ids['gig']}','{ids['type']}','{ids['client']}',CURRENT_DATE+1,1000,1000,'SEK','TEST Business {role} gig','accepted','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;")
 sql.append(f"INSERT INTO gig_dates(gig_id,date) SELECT '{ids['gig']}',CURRENT_DATE+1 WHERE NOT EXISTS(SELECT 1 FROM gig_dates WHERE gig_id='{ids['gig']}');")
 number=990051 if role=='owner' else 990052
 sql.append(f"INSERT INTO invoices(id,client_id,invoice_number,invoice_date,due_date,subtotal,vat_rate,vat_amount,total,total_base,currency,status,company_id,user_id) VALUES ('{ids['invoice']}','{ids['client']}',{number},CURRENT_DATE,CURRENT_DATE+30,1000,0,0,1000,1000,'SEK','draft','{cid}','{uid}') ON CONFLICT(id) DO NOTHING;")
sql.append('COMMIT;')
subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1','-q'],input='\n'.join(sql),text=True,check=True)
print('Created local owner/member overview fixtures; no external operations.')
