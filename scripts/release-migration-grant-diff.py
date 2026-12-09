from pathlib import Path
import subprocess,json,collections
root=Path(__file__).resolve().parents[1]
query="""SELECT coalesce(json_agg(x),'[]') FROM (SELECT table_name,column_name,grantee,privilege_type FROM information_schema.column_privileges WHERE table_schema='public' AND grantee IN ('anon','authenticated','service_role') ORDER BY 1,2,3,4) x;"""
def read(args,q):return json.loads(subprocess.run(args+['-X','-qAt','-v','ON_ERROR_STOP=1','-c',q],text=True,capture_output=True,check=True).stdout)
active=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres']
fresh=['docker','exec','-u','postgres','supabase_db_amida-release-20261204','psql','-h','127.0.0.1','-p','5433','-d','postgres']
old,new=read(active,query),read(fresh,query)
key=lambda r:tuple(r[k] for k in ['table_name','column_name','grantee','privilege_type'])
freshset={key(r) for r in new};groups=collections.defaultdict(list)
for r in old:
 if key(r) not in freshset:groups[(r['table_name'],r['grantee'],r['privilege_type'])].append(r['column_name'])
missing=[dict(table=t,role=r,privilege=p,columns=sorted(cols)) for (t,r,p),cols in sorted(groups.items())]
tableq="SELECT coalesce(json_agg(x),'[]') FROM (SELECT table_name,grantee,privilege_type FROM information_schema.table_privileges WHERE table_schema='public' AND grantee IN ('anon','authenticated','service_role') AND privilege_type IN ('DELETE','TRUNCATE','TRIGGER','REFERENCES') ORDER BY 1,2,3) x;"
table_old,table_new=read(active,tableq),read(fresh,tableq)
tk=lambda row:(row['table_name'],row['grantee'],row['privilege_type'])
fresh_tables={tk(row) for row in table_new}
missing_tables=[row for row in table_old if tk(row) not in fresh_tables]
bucketq="SELECT coalesce(json_agg(json_build_object('id',id,'public',public)),'[]') FROM storage.buckets;"
report={'localOnly':True,'freshInstance':'dedicated temporary PostgreSQL cluster on container internal5433','missingComparedToLocalTest':missing,'missingTablePrivileges':missing_tables,'buckets':{'current':read(active,bucketq),'fresh':read(fresh,bucketq)},'limitations':['Local grants are comparison evidence, not automatically a desired permission policy. Review each before writing migration.','Legacy enum/amount and verified missing-column bridges were applied; still require tracked bootstrap source.','Existing app database unchanged.']}
(root/'../amida/review/implementation-migration-grant-diff-20261204.json').write_text(json.dumps(report,indent=2)+'\n')
for m in missing:print(m['table'],m['role'],m['privilege'],len(m['columns']),'columns')
print('Missing table privileges:',json.dumps([r for r in missing_tables if r['privilege_type']!='REFERENCES']))
print('Buckets:',json.dumps(report['buckets']))
