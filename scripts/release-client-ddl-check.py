from pathlib import Path
import subprocess,json
root=Path(__file__).resolve().parents[1]
cmd=['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-qAt','-v','ON_ERROR_STOP=1']
def run(sql):return subprocess.run(cmd,input=sql,text=True,capture_output=True)
name='release_ddl_probe_20261204'
assert run("SELECT to_regclass('public."+name+"');").stdout.strip()==''
setup=f"CREATE TABLE public.{name}(id int); ALTER TABLE public.{name} ENABLE ROW LEVEL SECURITY; INSERT INTO public.{name} VALUES(1); GRANT SELECT,DELETE,TRUNCATE,TRIGGER ON public.{name} TO authenticated;"
try:
 assert run(setup).returncode==0
 # Only this disposable one-row table is truncated, inside a rolled-back transaction.
 before=run(f"BEGIN; SET LOCAL ROLE authenticated; TRUNCATE public.{name}; RESET ROLE; SELECT count(*) FROM public.{name}; ROLLBACK;")
 assert before.returncode==0 and before.stdout.strip()=='0',before.stderr
 migrated=run((root/'supabase/migrations/131_no_client_table_ddl.sql').read_text());assert migrated.returncode==0,migrated.stderr
 after=run(f"BEGIN; SET LOCAL ROLE authenticated; TRUNCATE public.{name}; ROLLBACK;")
 assert after.returncode!=0 and 'permission denied' in after.stderr
 q=run("SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='public' AND c.relkind IN ('r','p') AND (has_table_privilege('anon',c.oid,'TRUNCATE') OR has_table_privilege('authenticated',c.oid,'TRUNCATE') OR has_table_privilege('anon',c.oid,'TRIGGER') OR has_table_privilege('authenticated',c.oid,'TRIGGER'));"+f"SELECT count(*) FROM public.{name}; SELECT has_table_privilege('authenticated','public.gigs','DELETE');")
 assert q.returncode==0 and q.stdout.strip().splitlines()==['0','1','t'],q.stdout
 assert run((root/'supabase/migrations/131_no_client_table_ddl.sql').read_text()).returncode==0
 print('PASS local client DDL: disposable proof before, denied after; normal DELETE retained')
finally:
 clean=run(f'DROP TABLE IF EXISTS public.{name};');assert clean.returncode==0
(root/'../amida/review/implementation-client-ddl-20261204.json').write_text(json.dumps({'localOnly':True,'migration':'131_no_client_table_ddl.sql','appliedToLocalAppDatabase':True,'productionNotInspectedOrModified':True,'proofBefore':'Authenticated TRUNCATE bypassed RLS on disposable one-row probe; transaction rolled back','proofAfter':'TRUNCATE denied on probe; all public tables lack anon/authenticated TRUNCATE and TRIGGER; normal gig DELETE remains','idempotent':True,'probeRemoved':True,'limitations':['This does not establish a remotely exploitable production route.','Other object owners default grants need separate production inventory before release.']},indent=2)+'\n')
