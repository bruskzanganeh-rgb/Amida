import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());cases=[]
for role in ['free','owner','member']:
 uid=a[role]['id']
 sql=f"""BEGIN;
 INSERT INTO positions(name,sort_order,user_id,company_id) SELECT 'TEST order '||n,900+n,'{uid}',company_id FROM company_members CROSS JOIN generate_series(1,2) n WHERE user_id='{uid}' AND removed_at IS NULL;
 CREATE FUNCTION public.release_fail_role_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('release.fail_order',true)='yes' THEN RAISE EXCEPTION 'TEST failure after writes' USING ERRCODE='P0004'; END IF; RETURN NULL; END $$;
 CREATE TRIGGER release_fail_role_order AFTER UPDATE ON positions FOR EACH STATEMENT EXECUTE FUNCTION public.release_fail_role_order();
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 DO $$ DECLARE ids uuid[]; before_order jsonb; after_order jsonb; BEGIN
 SELECT array_agg(id ORDER BY sort_order DESC,id),jsonb_object_agg(id,sort_order) INTO ids,before_order FROM positions;
 PERFORM set_config('release.fail_order','yes',true);
 BEGIN PERFORM reorder_positions(ids); RAISE EXCEPTION 'Expected failure'; EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 SELECT jsonb_object_agg(id,sort_order) INTO after_order FROM positions;
 IF before_order<>after_order THEN RAISE EXCEPTION 'Partial order persisted'; END IF;
 PERFORM set_config('release.fail_order','no',true);
 IF reorder_positions(ids)<>cardinality(ids) THEN RAISE EXCEPTION 'Wrong confirmed count'; END IF;
 IF (SELECT array_agg(id ORDER BY sort_order) FROM positions)<>ids THEN RAISE EXCEPTION 'Incorrect order'; END IF;
 PERFORM reorder_positions(ids);
 BEGIN PERFORM reorder_positions(array_append(ids,gen_random_uuid())); RAISE EXCEPTION 'Unknown role accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM reorder_positions(ARRAY[ids[1],ids[1]]); RAISE EXCEPTION 'Duplicate role accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN PERFORM reorder_positions(NULL); RAISE EXCEPTION 'Null accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF has_function_privilege('anon','reorder_positions(uuid[])','EXECUTE') THEN RAISE EXCEPTION 'Anonymous access'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 print('PASS atomic role order',role)
 cases.append({'role':role,'postWriteFailureRollsBackAll':True,'exactOrderAndReplay':True,'unknownDuplicateNullDenied':True,'anonymousDenied':True})
(root/'../amida/review/implementation-role-order-atomic-20261204.json').write_text(json.dumps({'localOnly':True,'rolledBack':True,'cases':cases},indent=2)+'\n')
