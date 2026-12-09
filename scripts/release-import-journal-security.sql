BEGIN;
DO $$ DECLARE r text; t text; p text; BEGIN
 FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
  FOREACH p IN ARRAY ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'] LOOP
   IF has_table_privilege(r,'public.import_item_identities',p) THEN RAISE EXCEPTION '% can % import ledger',r,p; END IF;
  END LOOP;
  IF has_function_privilege(r,'public.claim_import_item_identity()','EXECUTE') THEN RAISE EXCEPTION '% can call import trigger',r; END IF;
 END LOOP;
 FOREACH t IN ARRAY ARRAY['company_documents','expenses','invoices'] LOOP
  IF has_column_privilege('authenticated',t,'import_fingerprint','UPDATE') THEN RAISE EXCEPTION 'Mutable import fingerprint: %',t; END IF;
 END LOOP;
END $$;
INSERT INTO auth.users(id,email) VALUES('a1930000-0000-4000-8000-000000000001','import-journal-test@example.invalid');
INSERT INTO public.companies(id,company_name) VALUES('a1930000-0000-4000-8000-000000000002','TEST journal isolation');
INSERT INTO public.company_documents(id,company_id,user_id,file_name,file_path,import_fingerprint)
VALUES('a1930000-0000-4000-8000-000000000003','a1930000-0000-4000-8000-000000000002','a1930000-0000-4000-8000-000000000001','test.pdf','test-only-no-object',repeat('a',64));
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.import_item_identities WHERE id='a1930000-0000-4000-8000-000000000003' AND item_type='company_documents') THEN RAISE EXCEPTION 'Missing atomic claim'; END IF;
 BEGIN
  INSERT INTO public.company_documents(id,company_id,user_id,file_name,file_path,import_fingerprint)
  VALUES('a1930000-0000-4000-8000-000000000004','a1930000-0000-4000-8000-000000000002','a1930000-0000-4000-8000-000000000001',NULL,'test-only-no-object',repeat('b',64));
  RAISE EXCEPTION 'Invalid document accepted';
 EXCEPTION WHEN not_null_violation THEN NULL;
 END;
 IF EXISTS(SELECT 1 FROM public.import_item_identities WHERE id='a1930000-0000-4000-8000-000000000004') THEN RAISE EXCEPTION 'Failed insert retained claim'; END IF;
END $$;
DELETE FROM public.company_documents WHERE id='a1930000-0000-4000-8000-000000000003';
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.import_item_identities WHERE id='a1930000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION 'Deletion forgot retry tombstone'; END IF;
END $$;
DELETE FROM auth.users WHERE id='a1930000-0000-4000-8000-000000000001';
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM public.import_item_identities WHERE id='a1930000-0000-4000-8000-000000000003') THEN RAISE EXCEPTION 'Account deletion retained journal'; END IF;
END $$;
ROLLBACK;
