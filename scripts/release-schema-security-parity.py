"""Read-only local candidate/production-clone metadata comparison; no customer rows."""
from pathlib import Path
import subprocess,json
from datetime import datetime
ROOT=Path(__file__).resolve().parents[1]
SQL="""
SET search_path=pg_catalog;
SELECT json_build_object(
 'policies',(SELECT coalesce(json_agg(x),'[]') FROM (SELECT tablename,policyname,permissive,ARRAY(SELECT unnest(roles) ORDER BY 1) roles,cmd,qual,with_check FROM pg_policies WHERE schemaname='public') x),
 'grants',(SELECT coalesce(json_agg(x),'[]') FROM (SELECT r.rolname grantee,c.relname table_name,p.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace CROSS JOIN pg_roles r CROSS JOIN (VALUES('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER')) p(privilege_type) WHERE n.nspname='public' AND c.relkind IN ('r','p') AND r.rolname IN ('anon','authenticated','service_role') AND has_table_privilege(r.oid,c.oid,p.privilege_type)) x),
 'columnGrants',(SELECT coalesce(json_agg(x),'[]') FROM (SELECT r.rolname grantee,c.relname table_name,a.attname column_name,p.privilege_type FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_attribute a ON a.attrelid=c.oid CROSS JOIN pg_roles r CROSS JOIN (VALUES('SELECT'),('INSERT'),('UPDATE'),('REFERENCES')) p(privilege_type) WHERE n.nspname='public' AND c.relkind IN ('r','p') AND a.attnum>0 AND NOT a.attisdropped AND r.rolname IN ('anon','authenticated','service_role') AND has_column_privilege(r.oid,c.oid,a.attnum,p.privilege_type)) x),
 'rls',(SELECT coalesce(json_agg(x),'[]') FROM (SELECT c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p')) x),
 'constraints',(SELECT coalesce(json_agg(x),'[]') FROM (SELECT c.relname,k.conname,pg_get_constraintdef(k.oid) definition FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public') x),
 'triggers',(SELECT coalesce(json_agg(x),'[]') FROM (SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid) definition FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND NOT t.tgisinternal) x)
);
"""
def read(port,user):
 r=subprocess.run(['docker','exec','-i','-u','postgres','supabase_db_amida-release-20261204','psql','-X','-qAt','-h','127.0.0.1','-p',port,'-U',user,'-d','postgres','-v','ON_ERROR_STOP=1'],input=SQL,text=True,capture_output=True,timeout=30)
 if r.returncode:raise SystemExit('Local metadata query failed')
 return json.loads(r.stdout)
a=read('5432','supabase_admin');b=read('5435','restore_bootstrap');diff={}
for kind in a:
 x={json.dumps(r,sort_keys=True) for r in a[kind]};y={json.dumps(r,sort_keys=True) for r in b[kind]}
 diff[kind]={'candidateOnly':[json.loads(r) for r in sorted(x-y)],'rehearsalOnly':[json.loads(r) for r in sorted(y-x)]}
report={'date':datetime.now().astimezone().isoformat(),'status':'needs-review' if any(v['candidateOnly'] or v['rehearsalOnly'] for v in diff.values()) else 'passed','diff':diff,'productionWrites':False,'limits':['Public schema metadata only; no runtime authorization equivalence claim','Provider/bootstrap grantor identities excluded']}
(ROOT.parent/'amida/review/implementation-schema-security-parity-20261205.json').write_text(json.dumps(report,indent=2))
print(json.dumps({k:{side:len(rows) for side,rows in v.items()} for k,v in diff.items()}))
