import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
results=[]
for role in ['free','owner','member']:
 uid=a[role]['id'];foreign=a['owner' if role=='free' else 'free']['id']
 sql=f"""BEGIN;
 GRANT SELECT,INSERT,DELETE ON invoices,invoice_lines,invoice_gigs TO authenticated;
 GRANT UPDATE(gig_id) ON invoices TO authenticated;
 CREATE FUNCTION public.release_test_fail_delete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF current_setting('release.fail_delete',true)='yes' THEN RAISE EXCEPTION 'controlled delete failure' USING ERRCODE='P0004'; END IF; RETURN OLD; END $$;
 CREATE TRIGGER release_test_fail_delete BEFORE DELETE ON invoices FOR EACH ROW EXECUTE FUNCTION public.release_test_fail_delete();
 CREATE FUNCTION public.release_test_fail_gig_reset() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('release.fail_reset',true)='yes' AND NEW.status='completed' THEN RAISE EXCEPTION 'controlled gig reset failure' USING ERRCODE='P0005'; END IF; RETURN NEW; END $$;
 CREATE TRIGGER release_test_fail_gig_reset BEFORE UPDATE OF status ON gigs FOR EACH ROW EXECUTE FUNCTION public.release_test_fail_gig_reset();
 SELECT set_config('release.foreign_invoice',(SELECT id::text FROM invoices WHERE user_id='{foreign}' LIMIT 1),true);
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE c uuid; inv jsonb; first_id uuid; second_id uuid; gid uuid;
 BEGIN
 SELECT id INTO STRICT c FROM clients WHERE user_id='{uid}' LIMIT 1;
 inv:=jsonb_build_object('client_id',c,'invoice_date','2026-12-04','due_date','2027-01-03','subtotal',100,'vat_rate',25,'vat_amount',25,'total',125,'currency','SEK','exchange_rate',1);
 first_id:=create_invoice_with_lines(inv,'[{{"description":"TEST delete","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 SELECT gig_id INTO STRICT gid FROM invoice_gigs WHERE invoice_id=first_id;
 PERFORM set_config('release.fail_delete','yes',true);
 BEGIN PERFORM delete_invoice_with_links(first_id); RAISE EXCEPTION 'Expected controlled failure'; EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM invoices WHERE id=first_id) OR (SELECT count(*) FROM invoice_lines WHERE invoice_id=first_id)<>1 OR NOT EXISTS(SELECT 1 FROM invoice_gigs WHERE invoice_id=first_id) OR (SELECT status FROM gigs WHERE id=gid)<>'invoiced' THEN RAISE EXCEPTION 'Partial delete'; END IF;
 PERFORM set_config('release.fail_delete','no',true);
 second_id:=create_invoice_with_lines(inv,'[{{"description":"TEST second link","amount":100,"vat_rate":25}}]',ARRAY[gid],gen_random_uuid());
 -- Legacy-only remaining link must protect gig status too.
 UPDATE invoices SET gig_id=gid WHERE id=second_id;
 DELETE FROM invoice_gigs WHERE invoice_id=second_id;
 PERFORM delete_invoice_with_links(first_id);
 IF EXISTS(SELECT 1 FROM invoices WHERE id=first_id) OR EXISTS(SELECT 1 FROM invoice_lines WHERE invoice_id=first_id) THEN RAISE EXCEPTION 'Delete incomplete'; END IF;
 IF (SELECT status FROM gigs WHERE id=gid)<>'invoiced' THEN RAISE EXCEPTION 'Other legacy invoice ignored'; END IF;
 PERFORM set_config('release.fail_reset','yes',true);
 BEGIN PERFORM delete_invoice_with_links(second_id); RAISE EXCEPTION 'Expected reset failure'; EXCEPTION WHEN SQLSTATE 'P0005' THEN NULL; END;
 IF NOT EXISTS(SELECT 1 FROM invoices WHERE id=second_id) OR (SELECT count(*) FROM invoice_lines WHERE invoice_id=second_id)<>1 OR (SELECT status FROM gigs WHERE id=gid)<>'invoiced' THEN RAISE EXCEPTION 'Reset failure left partial deletion'; END IF;
 PERFORM set_config('release.fail_reset','no',true);
 PERFORM delete_invoice_with_links(second_id);
 IF (SELECT status FROM gigs WHERE id=gid)<>'completed' THEN RAISE EXCEPTION 'Last legacy link not reset'; END IF;
 BEGIN PERFORM delete_invoice_with_links(current_setting('release.foreign_invoice')::uuid); RAISE EXCEPTION 'Foreign invoice allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM delete_invoice_with_links(first_id); RAISE EXCEPTION 'Missing invoice reported success'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF has_function_privilege('anon','public.delete_invoice_with_links(uuid)','EXECUTE') THEN RAISE EXCEPTION 'Anon allowed'; END IF;
 END $$;
 ROLLBACK;"""
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'failedDeleteRollsBackLinesHeaderLinksAndStatus':True,'remainingLegacyInvoicePreservesGigStatus':True,'lastLegacyLinkResetsGig':True,'gigResetFailureRollsBackInvoiceAndLines':True,'foreignAndMissingInvoiceDenied':True,'anonDenied':True})
(root/'../amida/review/implementation-invoice-delete-20261204.json').write_text(json.dumps({'localOnly':True,'testDataRolledBack':True,'cases':results,'remaining':['Browser deletion from both UI paths','concurrent links and retry UX']},indent=2)+'\n')
