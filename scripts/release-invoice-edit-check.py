import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text());results=[]
for role in ['free','owner','member']:
 uid=a[role]['id']
 sql=f"""BEGIN;
 GRANT SELECT,INSERT,UPDATE,DELETE ON invoices,invoice_lines TO authenticated;
 CREATE FUNCTION public.release_edit_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.description='TEST fail edit' THEN RAISE EXCEPTION 'controlled line failure' USING ERRCODE='P0004'; END IF; RETURN NEW; END $$;
 CREATE TRIGGER release_edit_fail BEFORE INSERT OR UPDATE ON invoice_lines FOR EACH ROW EXECUTE FUNCTION release_edit_fail();
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE c uuid; inv jsonb; saved uuid; lineid uuid; content jsonb; result jsonb; rev bigint;
 BEGIN
 SELECT id INTO STRICT c FROM clients WHERE user_id='{uid}' LIMIT 1;
 inv:=jsonb_build_object('client_id',c,'invoice_date','2026-12-04','due_date','2027-01-03','subtotal',100,'vat_rate',25,'vat_amount',25,'total',125,'currency','SEK','exchange_rate',1);
 saved:=create_invoice_with_lines(inv,'[{{"description":"TEST original","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 SELECT id INTO STRICT lineid FROM invoice_lines WHERE invoice_id=saved;
 SELECT content_revision INTO rev FROM invoices WHERE id=saved;
 content:=jsonb_build_array(jsonb_build_object('id',lineid,'description','TEST retained ID','amount',200,'vat_rate',25),jsonb_build_object('description','TEST new zero VAT','amount',50,'vat_rate',0));
 result:=edit_invoice_with_lines(saved,rev,inv||'{{"subtotal":250,"vat_amount":50,"total":300}}',content,false);
 IF (result->>'total')::numeric<>300 OR (SELECT count(*) FROM invoice_lines WHERE invoice_id=saved)<>2 OR NOT EXISTS(SELECT 1 FROM invoice_lines WHERE id=lineid AND amount=200) THEN RAISE EXCEPTION 'Edit mismatch'; END IF;
 BEGIN PERFORM edit_invoice_with_lines(saved,rev,inv,content,false); RAISE EXCEPTION 'Stale edit accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 rev:=(result->>'content_revision')::bigint;
 BEGIN PERFORM edit_invoice_with_lines(saved,rev,inv||'{{"subtotal":5,"vat_amount":0,"total":5}}','[{{"description":"TEST fail edit","amount":5,"vat_rate":0}}]',false); RAISE EXCEPTION 'Expected line failure'; EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 IF (SELECT total FROM invoices WHERE id=saved)<>300 OR (SELECT count(*) FROM invoice_lines WHERE invoice_id=saved)<>2 OR (SELECT content_revision FROM invoices WHERE id=saved)<>rev THEN RAISE EXCEPTION 'Partial edit survived'; END IF;
 BEGIN PERFORM edit_invoice_with_lines(saved,rev,inv,content,false); RAISE EXCEPTION 'Mismatch accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 result:=edit_invoice_with_lines(saved,rev,inv||'{{"subtotal":250,"vat_amount":40,"total":290}}',content,true);
 IF NOT (result->>'totals_overridden')::boolean OR (result->>'total')::numeric<>290 THEN RAISE EXCEPTION 'Explicit correction lost'; END IF;
 rev:=(result->>'content_revision')::bigint;
 BEGIN PERFORM edit_invoice_with_lines(saved,rev,inv,jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'description','TEST foreign line','amount',100,'vat_rate',25)),false); RAISE EXCEPTION 'Foreign line accepted'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_function_privilege('anon','public.edit_invoice_with_lines(uuid,bigint,jsonb,jsonb,boolean)','EXECUTE') THEN RAISE EXCEPTION 'Anon allowed'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'mixedVatRowsAndTotalsSavedTogether':True,'existingLineIdRetained':True,'staleRevisionDenied':True,'failedLineRollsBackDeletionAndHeader':True,'mismatchRejectedUnlessExplicitCorrection':True,'foreignLineIdDenied':True,'anonDenied':True})
(root/'../amida/review/implementation-invoice-edit-atomic-20261204.json').write_text(json.dumps({'localOnly':True,'testDataRolledBack':True,'cases':results,'remaining':['UI integration and unified form','Cross-company invoice negative case','Real simultaneous edits','Save retry UX','Imported/no-row and exempt line cases']},indent=2)+'\n')
