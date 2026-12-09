BEGIN;
DO $$ DECLARE uid uuid:=gen_random_uuid(); token uuid; replacement uuid; files jsonb:='[{"bucket":"expenses","path":"receipts/test.pdf"}]'; i smallint; BEGIN
 INSERT INTO auth.users(id,email) VALUES(uid,'manifest-test-'||uid||'@example.invalid');
 PERFORM set_config('request.jwt.claim.role','service_role',true);
 token:=(public.claim_account_deletion(uid)->>'lease_token')::uuid;
 BEGIN PERFORM public.advance_account_deletion(uid,token,0::smallint); RAISE EXCEPTION 'Missing manifest accepted'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 BEGIN PERFORM public.account_deletion_files(uid,token,'[{"bucket":"expenses","path":"../escape.pdf"}]'); RAISE EXCEPTION 'Unsafe path accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
 PERFORM public.account_deletion_files(uid,token,files);
 PERFORM public.account_deletion_files(uid,token,files);
 BEGIN PERFORM public.account_deletion_files(uid,token,'[]'); RAISE EXCEPTION 'Frozen manifest replaced'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 UPDATE public.account_deletion_progress SET lease_until=now()-interval '1 minute' WHERE user_id=uid;
 replacement:=(public.claim_account_deletion(uid)->>'lease_token')::uuid;
 BEGIN PERFORM public.account_deletion_files(uid,token); RAISE EXCEPTION 'Stale worker read manifest'; EXCEPTION WHEN serialization_failure THEN NULL; END;
 IF public.account_deletion_files(uid,replacement)->'files' IS DISTINCT FROM files THEN RAISE EXCEPTION 'Manifest lost on retry'; END IF;
 FOR i IN 0..3 LOOP PERFORM public.advance_account_deletion(uid,replacement,i::smallint); END LOOP;
 IF EXISTS(SELECT 1 FROM public.account_deletion_progress p WHERE p.user_id=uid AND p.files IS NOT NULL) THEN RAISE EXCEPTION 'File paths retained after completion'; END IF;
 IF has_function_privilege('authenticated','public.account_deletion_files(uuid,uuid,jsonb)','EXECUTE') THEN RAISE EXCEPTION 'Manifest exposed'; END IF;
END $$;
ROLLBACK;
