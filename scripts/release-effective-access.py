"""Compare effective public-schema privileges on an archived baseline and local release copies."""
import hashlib
import json
import re
import subprocess
from collections import Counter
from datetime import datetime
from pathlib import Path

root = Path(__file__).resolve().parents[1]
private = root / '.release-test/production-schema-20261205'
review = root.parent / 'amida/review'
container = ['docker', 'exec', '-i', '-u', 'postgres', 'supabase_db_amida-release-20261204']
baseline = '/tmp/amida_access_baseline_20261205'
digest = hashlib.sha256((private/'schema.dump').read_bytes()).hexdigest()

def run(args, body=None):
    result = subprocess.run(args, input=body, capture_output=True)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors='replace')[-600:])
    return result.stdout

def psql(port):
    return [*container,'psql','-X','-qAt','-h','127.0.0.1','-p',port,'-U','restore_bootstrap','-d','postgres','-v','ON_ERROR_STOP=1']

if subprocess.run([*container,'test','-e',baseline]).returncode:
    run([*container,'initdb','-D',baseline,'-U','restore_bootstrap','-A','trust','--no-locale'])
    options = '-p 5437 -h 127.0.0.1 -c shared_preload_libraries=pg_cron,pg_net -c cron.database_name=postgres -c cron.launch_active_jobs=off -c pg_net.database_name=restore_net_disabled'
    run([*container,'pg_ctl','-D',baseline,'-l',baseline+'/server.log','-o',options,'start'])
    run(psql('5437'),re.sub(rb'GRANTED BY supabase_admin',b'GRANTED BY restore_bootstrap',(private/'roles.sql').read_bytes()))
    run([*container,'pg_restore','-h','127.0.0.1','-p','5437','-U','restore_bootstrap','-d','postgres','--exit-on-error'],(private/'schema.dump').read_bytes())
    run(psql('5437'),f"CREATE SCHEMA release_test; CREATE TABLE release_test.baseline(hash text); INSERT INTO release_test.baseline VALUES ('{digest}');".encode())
assert run(psql('5437'),b'SELECT hash FROM release_test.baseline').decode().strip()==digest

query = """
WITH roles(r) AS (VALUES ('anon'::text), ('authenticated'), ('service_role')),
rels AS (SELECT c.* FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f')),
entries AS (
 SELECT r,'table' kind,c.relname::text object,p FROM roles CROSS JOIN rels c
 CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p
 WHERE has_table_privilege(r,c.oid,p)
 UNION ALL SELECT r,'column',c.relname||'.'||a.attname,p FROM roles CROSS JOIN rels c JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
 CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p WHERE has_column_privilege(r,c.oid,a.attnum,p)
 UNION ALL SELECT r,'routine',f.proname||'('||oidvectortypes(f.proargtypes)||')','EXECUTE'
 FROM roles CROSS JOIN pg_proc f JOIN pg_namespace n ON n.oid=f.pronamespace WHERE n.nspname='public' AND has_function_privilege(r,f.oid,'EXECUTE')
) SELECT coalesce(json_agg(json_build_array(r,kind,object,p)), '[]') FROM entries;
"""
def catalog(command):
    return {tuple(row) for row in json.loads(run(command,query.encode()))}
before = catalog(psql('5437'))
after = catalog(psql('5435'))
test = catalog(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1'])
def delta(a,b):
    return {'added': sorted(b-a), 'removed': sorted(a-b)}
changes = {'baselineToCandidate':delta(before,after),'candidateToTest':delta(after,test)}
(private/'effective-access-differences.json').write_text(json.dumps(changes))
counts={name:{direction:dict(sorted(Counter(f'{r}/{kind}' for r,kind,_,_ in values).items())) for direction,values in change.items()} for name,change in changes.items()}
routines = {'reserve_subscription_purchase','release_subscription_purchase','activate_subscription_purchase','claim_subscription_purchase','refresh_stripe_checkout_preparation'}
for catalog_name, entries in [('candidate',after),('test',test)]:
    targeted = {(r,obj.split('(')[0]) for r,kind,obj,_ in entries if kind=='routine' and obj.split('(')[0] in routines}
    assert targeted == {('service_role',name) for name in routines}, catalog_name
    assert {(r,p) for r,kind,obj,p in entries if kind=='table' and obj=='subscription_purchase_attempts'} == {('service_role',p) for p in ['SELECT','INSERT','UPDATE','DELETE']}, catalog_name
    assert not any(r!='service_role' and kind=='column' and obj.startswith('subscription_purchase_attempts.') for r,kind,obj,_ in entries)
    handover_fields = {'id','company_id','owner_id','successor_id','renewal_at','accepted_at','payment_confirmed_at'}
    client_fields = {(role,obj.split('.')[1],priv) for role,kind,obj,priv in entries
                     if role!='service_role' and kind=='column' and obj.startswith('business_owner_offers.')}
    assert client_fields == {('authenticated',field,'SELECT') for field in handover_fields}, catalog_name
    assert not any(role!='service_role' and kind=='table' and obj=='business_owner_offers'
                   for role,kind,obj,_ in entries), catalog_name
    finish_routines = {'commit_business_handover','complete_renewed_business_handover',
                       'complete_paid_owner_restart','complete_renewed_business_handover_with_capacity',
                       'complete_paid_owner_restart_with_capacity','record_paid_max_period'}
    assert {(role,obj.split('(')[0]) for role,kind,obj,_ in entries if kind=='routine' and obj.split('(')[0] in finish_routines} == {('service_role',name) for name in finish_routines}, catalog_name
report={'date':datetime.now().astimezone().isoformat(),'snapshotSha256':digest,'localOnly':True,'productionWrites':False,'counts':counts,'purchaseAccess':'Five routines and four table privileges restricted to service role in both release and test schemas. No client column privileges.', 'limits':['Public-schema table, column and routine privileges. Row policies, row ownership, function bodies, storage and HTTP enforcement are separate checks.','Counts include new objects and privileges implied by table grants. Differences require individual classification.']}
report['ownerHandoverAccess'] = {'checkedIn':['candidate','test'],'clientReadFields':sorted(handover_fields),'finalizationRoutines':sorted(finish_routines),'clientTableWrites':False,'finalizationRestrictedToService':True}
# Validate the predicates as deployed, without querying any account rows.
policy_sql = """SELECT coalesce(json_agg(json_build_array(tablename,policyname,permissive,roles,cmd,qual,with_check) ORDER BY tablename,policyname),'[]') FROM pg_policies WHERE schemaname='public'"""
local_cmd = ['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
policies = [json.loads(run(cmd,policy_sql.encode())) for cmd in [psql('5435'),local_cmd]]
def policy_map(rows): return {(row[0], row[1]):row[2:] for row in rows}
candidate_policies,test_policies=map(policy_map,policies)
policy_diff = [list(key) for key in sorted(candidate_policies.keys() | test_policies.keys()) if candidate_policies.get(key)!=test_policies.get(key)]
report['publicRowPolicies'] = {'candidateCount':len(candidate_policies),'testCount':len(test_policies),'differentNamesOrDefinitions':policy_diff}
# Distinguish an upgrade regression from pre-existing differences in the test fixture.
baseline_policies = policy_map(json.loads(run(psql('5437'),policy_sql.encode())))
report['publicRowPolicies']['differences'] = [
    {'table': table, 'policy': name,
     'inArchive': (table, name) in baseline_policies,
     'inCandidate': (table, name) in candidate_policies,
     'inTest': (table, name) in test_policies,
     'archiveMatchesCandidate': baseline_policies.get((table, name)) == candidate_policies.get((table, name)),
     'candidateDefinition': candidate_policies.get((table, name))}
    for table, name in policy_diff
]
unprotected_sql = """SELECT coalesce(json_agg(c.relname ORDER BY c.relname),'[]') FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','f') AND NOT c.relrowsecurity AND EXISTS (SELECT FROM unnest(ARRAY['anon','authenticated']) r WHERE has_table_privilege(r,c.oid,'SELECT,INSERT,UPDATE,DELETE') OR has_any_column_privilege(r,c.oid,'SELECT,INSERT,UPDATE'))"""
report['accessibleRelationsWithoutRowSecurity'] = {name:json.loads(run(cmd,unprotected_sql.encode())) for name,cmd in [('candidate',psql('5435')),('test',local_cmd)]}
(review/'implementation-effective-access-20261205.json').write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(counts))
