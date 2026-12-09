import json,subprocess
from pathlib import Path
root=Path(__file__).resolve().parents[1]
a=json.loads((root/'.release-test/supabase/.env.local.accounts.json').read_text())
results=[]
for role in ['free','owner','member']:
 uid=a[role]['id']
 foreign_uid=a['owner' if role=='free' else 'free']['id']
 sql=f"""BEGIN;
 GRANT SELECT,INSERT ON public.invoices,public.invoice_lines,public.invoice_gigs,public.gig_types TO authenticated;
 GRANT SELECT ON public.companies,public.usage_tracking TO authenticated;
 GRANT INSERT ON public.gigs TO authenticated;
 GRANT UPDATE(status) ON public.gigs TO authenticated;
 CREATE FUNCTION public.release_test_fail_line() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
 IF NEW.description='TEST force failure' THEN RAISE EXCEPTION 'controlled line failure' USING ERRCODE='P0004'; END IF; RETURN NEW; END $$;
 CREATE TRIGGER release_test_fail_line BEFORE INSERT ON public.invoice_lines FOR EACH ROW EXECUTE FUNCTION public.release_test_fail_line();
 SELECT set_config('release.foreign_gig',(SELECT id::text FROM public.gigs WHERE user_id='{foreign_uid}' LIMIT 1),true);
 SELECT set_config('release.foreign_client',(SELECT id::text FROM public.clients WHERE user_id='{foreign_uid}' LIMIT 1),true);
 SET LOCAL ROLE authenticated;
 SELECT set_config('request.jwt.claim.sub','{uid}',true);
 SELECT set_config('request.jwt.claim.role','authenticated',true);
 DO $$ DECLARE c uuid; inv jsonb; n integer; before_count integer; saved uuid; gid uuid; retry_id uuid; request_key uuid:=gen_random_uuid(); usage_before int;
 BEGIN
 SELECT id INTO STRICT c FROM public.clients WHERE user_id='{uid}' LIMIT 1;
 inv:=jsonb_build_object('client_id',c,'invoice_date','2026-12-04','due_date','2027-01-03','subtotal',100,'vat_rate',25,'vat_amount',25,'total',125,'currency','SEK','exchange_rate',1);
 SELECT COALESCE((SELECT invoice_count FROM public.usage_tracking WHERE user_id=auth.uid() AND year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()))),0) INTO usage_before;
 SELECT count(*) INTO before_count FROM public.invoices;
 SELECT next_invoice_number INTO n FROM public.companies WHERE id=public.get_user_company_id();
 BEGIN
 PERFORM public.create_invoice_with_lines(inv,'[{{"description":"TEST force failure","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 RAISE EXCEPTION 'Expected line error';
 EXCEPTION WHEN SQLSTATE 'P0004' THEN NULL; END;
 IF (SELECT count(*) FROM public.invoices)<>before_count THEN RAISE EXCEPTION 'Partial invoice survived'; END IF;
 IF COALESCE((SELECT invoice_count FROM public.usage_tracking WHERE user_id=auth.uid() AND year=extract(year FROM timezone('UTC',now())) AND month=extract(month FROM timezone('UTC',now()))),0)<>usage_before THEN RAISE EXCEPTION 'Failed save consumed quota'; END IF;
 IF (SELECT next_invoice_number FROM public.companies WHERE id=public.get_user_company_id())<>n THEN RAISE EXCEPTION 'Number not rolled back'; END IF;
 saved:=public.create_invoice_with_lines(inv,'[{{"description":"TEST standalone","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 IF (SELECT total FROM public.invoices WHERE id=saved)<>125 OR (SELECT count(*) FROM public.invoice_lines WHERE invoice_id=saved)<>1 THEN RAISE EXCEPTION 'Totals/lines mismatch'; END IF;
 SELECT gig_id INTO STRICT gid FROM public.invoice_gigs WHERE invoice_id=saved;
 IF (SELECT fee FROM public.gigs WHERE id=gid)<>100 OR (SELECT status FROM public.gigs WHERE id=gid)<>'invoiced' THEN RAISE EXCEPTION 'Standalone income missing'; END IF;
 BEGIN
 PERFORM public.create_invoice_with_lines(inv||'{{"total":999}}','[{{"description":"TEST inconsistent","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 RAISE EXCEPTION 'Expected invalid totals'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 BEGIN
 PERFORM public.create_invoice_with_lines(inv,'[{{"description":"TEST inaccessible gig","amount":100,"vat_rate":25}}]',ARRAY[gen_random_uuid()],gen_random_uuid());
 RAISE EXCEPTION 'Expected gig denial'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 -- Same operation key returns same invoice and never consumes another number.
 saved:=public.create_invoice_with_lines(inv,'[{{"description":"TEST retry","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],request_key);
 SELECT next_invoice_number INTO n FROM public.companies WHERE id=public.get_user_company_id();
 SELECT count(*) INTO before_count FROM public.invoices;
 retry_id:=public.create_invoice_with_lines(inv,'[{{"description":"TEST retry","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],request_key);
 IF retry_id<>saved OR (SELECT count(*) FROM public.invoices)<>before_count OR (SELECT next_invoice_number FROM public.companies WHERE id=public.get_user_company_id())<>n THEN RAISE EXCEPTION 'Retry duplicated invoice or number'; END IF;
 BEGIN
 PERFORM public.create_invoice_with_lines(inv,'[{{"description":"TEST changed content","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],request_key);
 RAISE EXCEPTION 'Changed retry accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 -- Existing visible gig: exactly one link and same gig status updated.
 SELECT id,client_id INTO STRICT gid,c FROM public.gigs WHERE user_id='{uid}' AND status='accepted' LIMIT 1;
 inv:=inv||jsonb_build_object('client_id',c);
 saved:=public.create_invoice_with_lines(inv,'[{{"description":"TEST linked gig","amount":100,"vat_rate":25}}]',ARRAY[gid,gid],gen_random_uuid());
 IF (SELECT count(*) FROM public.invoice_gigs WHERE invoice_id=saved)<>1 OR (SELECT status FROM public.gigs WHERE id=gid)<>'invoiced' THEN RAISE EXCEPTION 'Existing gig not linked once'; END IF;
 SELECT count(*) INTO before_count FROM public.invoices;
 SELECT next_invoice_number INTO n FROM public.companies WHERE id=public.get_user_company_id();
 BEGIN
 PERFORM public.create_invoice_with_lines(inv,'[{{"description":"TEST foreign gig","amount":100,"vat_rate":25}}]',ARRAY[current_setting('release.foreign_gig')::uuid],gen_random_uuid());
 RAISE EXCEPTION 'Expected foreign gig denial'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 PERFORM public.create_invoice_with_lines(inv||jsonb_build_object('client_id',current_setting('release.foreign_client')::uuid),'[{{"description":"TEST foreign client","amount":100,"vat_rate":25}}]',ARRAY[]::uuid[],gen_random_uuid());
 RAISE EXCEPTION 'Expected foreign client denial'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 IF (SELECT count(*) FROM public.invoices)<>before_count OR (SELECT next_invoice_number FROM public.companies WHERE id=public.get_user_company_id())<>n THEN RAISE EXCEPTION 'Denied operation changed invoice/counter'; END IF;
 IF has_function_privilege('anon','public.create_invoice_with_lines(jsonb,jsonb,uuid[],uuid)','EXECUTE') THEN RAISE EXCEPTION 'Anonymous execute allowed'; END IF;
 END $$;
 ROLLBACK;
 """
 r=subprocess.run(['/opt/homebrew/opt/libpq/bin/psql','postgresql://postgres:postgres@127.0.0.1:58322/postgres','-X','-v','ON_ERROR_STOP=1'],input=sql,text=True,capture_output=True)
 print(('PASS ' if r.returncode==0 else 'FAIL ')+role)
 if r.returncode:print(r.stderr);raise SystemExit(1)
 results.append({'role':role,'lineFailureRollsBackHeaderAndNumber':True,'lineFailureRollsBackQuota':True,'standaloneGigAndLinkPreserved':True,'mismatchedTotalsRejected':True,'unavailableGigRejected':True,'existingGigLinkedOnce':True,'foreignClientAndGigDeniedWithoutSideEffects':True,'anonymousExecuteDenied':True,'sameKeyReturnsSameInvoiceWithoutNumberChange':True,'changedPayloadForSameKeyRejected':True})
(root/'../amida/review/implementation-invoice-atomic-20261204.json').write_text(json.dumps({'localOnly':True,'allTestDataRolledBack':True,'cases':results,'remaining':['UI connection','concurrent/retry outcomes','Free quota enforcement']},indent=2)+'\n')
