import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
results=[]
for role in ['free','owner','member']:
 uid=a[role]['id'];foreign=a['owner' if role=='free' else 'free']['id']
 sql=f"""BEGIN;
 CREATE FUNCTION public.release_test_fail_paid() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF current_setting('release.fail_paid',true)='yes' AND NEW.status='paid' THEN RAISE EXCEPTION 'controlled payment failure' USING ERRCODE='P0004'; END IF; RETURN NEW; END $$;
 CREATE TRIGGER zz_release_test_fail_paid AFTER UPDATE ON invoices FOR EACH ROW EXECUTE FUNCTION public.release_test_fail_paid();
 SELECT set_config('release.foreign_invoice',(SELECT id::text FROM invoices WHERE user_id='{foreign}' LIMIT 1),true);
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE c uuid; inv jsonb; iid uuid; gid uuid; rev bigint;
 BEGIN
 SELECT id INTO STRICT c FROM clients WHERE user_id='{uid}' LIMIT 1;
 inv:=jsonb_build_object('client_id',c,'invoice_date','2026-12-04','due_date','2027-01-03','subtotal',100,'vat_rate',25,'vat_amount',25,'total',125,'currency','SEK','exchange_rate',1);
 iid:=create_invoice_with_lines(inv,'[{{"description":"TEST payment","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 SELECT gig_id INTO STRICT gid FROM invoice_gigs WHERE invoice_id=iid;
 PERFORM set_config('release.fail_paid','yes',true);
 BEGIN PERFORM mark_invoice_paid(iid,'2026-12-04'); RAISE EXCEPTION 'Expected failure'; EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 IF (SELECT status FROM invoices WHERE id=iid)='paid' OR (SELECT status FROM gigs WHERE id=gid)<>'invoiced' THEN RAISE EXCEPTION 'Partial payment update'; END IF;
 PERFORM set_config('release.fail_paid','no',true);
 IF mark_invoice_paid(iid,'2026-12-04')<>iid THEN RAISE EXCEPTION 'Wrong ID'; END IF;
 IF (SELECT status FROM invoices WHERE id=iid)<>'paid' OR (SELECT status FROM gigs WHERE id=gid)<>'paid' OR (SELECT paid_date FROM invoices WHERE id=iid)<>'2026-12-04' THEN RAISE EXCEPTION 'Payment incomplete'; END IF;
 SELECT content_revision INTO rev FROM invoices WHERE id=iid;
 PERFORM mark_invoice_paid(iid,'2026-12-05');
 IF (SELECT paid_date FROM invoices WHERE id=iid)<>'2026-12-04' OR (SELECT content_revision FROM invoices WHERE id=iid)<>rev THEN RAISE EXCEPTION 'Replay changed payment'; END IF;
 BEGIN PERFORM mark_invoice_paid(current_setting('release.foreign_invoice')::uuid,'2026-12-04'); RAISE EXCEPTION 'Foreign invoice allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM mark_invoice_paid(gen_random_uuid(),'2026-12-04'); RAISE EXCEPTION 'Missing invoice allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM mark_invoice_paid(iid,NULL); RAISE EXCEPTION 'Missing date allowed'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 IF has_function_privilege('anon','public.mark_invoice_paid(uuid,date)','EXECUTE') THEN RAISE EXCEPTION 'Anon allowed'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'postSyncFailureRollsBackInvoiceAndGig':True,'paymentUpdatesInvoiceAndGig':True,'replayPreservesDateAndRevision':True,'foreignAndMissingDenied':True,'missingDateDenied':True,'anonDenied':True})
(root/'../amida/review/implementation-invoice-paid-atomic-20261204.json').write_text(json.dumps({'localOnly':True,'testDataRolledBack':True,'actualGrants':True,'cases':results,'remaining':['Legacy-only link and multiple gigs','UI failure and success','Concurrent requests']},indent=2)+'\n')
