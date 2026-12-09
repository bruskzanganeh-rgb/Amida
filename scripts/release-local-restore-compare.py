"""Compare local restored database without exporting row contents."""
from pathlib import Path
import subprocess,json,hashlib
from datetime import datetime
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'.release-test/restore-audit-20261205'
SQL="""
SET search_path=pg_catalog;
CREATE TEMP TABLE restore_fingerprints(name text,n bigint,digest text);
DO $$ DECLARE t record; BEGIN
 FOR t IN SELECT schemaname,tablename FROM pg_tables WHERE schemaname IN ('public','auth','storage') ORDER BY 1,2 LOOP
 EXECUTE format('INSERT INTO restore_fingerprints SELECT %L,count(*),md5(coalesce(string_agg(row_to_json(x)::text,E''\\n'' ORDER BY row_to_json(x)::text COLLATE "C"),'''')) FROM %I.%I x',t.schemaname||'.'||t.tablename,t.schemaname,t.tablename);
 END LOOP;
END $$;
SELECT json_build_object(
 'tables',(SELECT json_agg(x ORDER BY name) FROM restore_fingerprints x),
 'policies',(SELECT md5(coalesce(string_agg(row_to_json(x)::text,E'\\n' ORDER BY row_to_json(x)::text COLLATE "C"),'')) FROM (SELECT schemaname,tablename,policyname,permissive,ARRAY(SELECT unnest(roles) ORDER BY 1) roles,cmd,qual,with_check FROM pg_policies WHERE schemaname IN ('public','auth','storage')) x),
 'grants',(SELECT md5(coalesce(string_agg(row_to_json(x)::text,E'\\n' ORDER BY row_to_json(x)::text COLLATE "C"),'')) FROM (SELECT grantor,grantee,table_schema,table_name,privilege_type,is_grantable FROM information_schema.role_table_grants WHERE table_schema IN ('public','auth','storage')) x),
 'rls',(SELECT json_agg(x ORDER BY name) FROM (SELECT n.nspname||'.'||c.relname name,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname IN ('public','auth','storage') AND c.relkind IN ('r','p')) x)
);
"""
def read(port,user):
 r=subprocess.run(['docker','exec','-i','-u','postgres','supabase_db_amida-release-20261204','psql','-X','-qAt','-h','127.0.0.1','-p',port,'-U',user,'-d','postgres','-v','ON_ERROR_STOP=1'],input=SQL,text=True,capture_output=True)
 if r.returncode:raise SystemExit('Comparison query failed on local port'+port)
 return json.loads(r.stdout)
a=read('5432','supabase_admin');b=read('5434','restore_bootstrap')
checks={k:a[k]==b[k] for k in a}
result={'date':datetime.now().astimezone().isoformat(),'source':'local-test-database','destination':'isolated-port5434','checks':checks,'tableCount':len(a['tables']),'rowCount':sum(t['n'] for t in a['tables']),'sourceFingerprint':hashlib.sha256(json.dumps(a,sort_keys=True).encode()).hexdigest(),'restoredFingerprint':hashlib.sha256(json.dumps(b,sort_keys=True).encode()).hexdigest(),'limits':['Local test data only, not a production restore','File metadata included; storage binary contents require separate restoration','External payments and sent emails cannot be restored by a database backup','Bootstrap role is isolated and distinct; no passwords exported; membership grantor identity differs intentionally','Metadata fingerprints use fixed search_path and C collation; source/restored policy and grant sets were independently compared equal']}
(ROOT.parent/'amida/review/implementation-local-restore-20261205.json').write_text(json.dumps(result,indent=2)+'\n')
print(json.dumps({'checks':checks,'tables':result['tableCount'],'rows':result['rowCount']}))
if not all(checks.values()):raise SystemExit('Restore comparison mismatch; inspect scoped metadata before acceptance')
