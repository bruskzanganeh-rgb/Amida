BEGIN;
DO $$ DECLARE value text; BEGIN
 FOREACH value IN ARRAY ARRAY[
 'receipts/test.pdf',
 'https://test.invalid/storage/v1/object/public/expenses/receipts/test.pdf',
 'HTTPS://test.invalid/storage/v1/object/public/expenses/receipts/test.pdf',
 'https://test.invalid/storage/v1/object/sign/expenses/%72eceipts/test.pdf?token=test',
 'https://test.invalid/storage/v1/object/public/expenses/receipts/../receipts/test.pdf',
 'https://test.invalid/storage/v1/object/public/expenses/receipts/%2e%2e/receipts/test.pdf'
 ] LOOP
  IF public.receipt_reference_key(value) IS DISTINCT FROM 'receipts/test.pdf' THEN RAISE EXCEPTION 'Equivalent reference was not normalized'; END IF;
 END LOOP;
 IF public.receipt_reference_key('https://test.invalid/storage/v1/object/public/expenses/%ff') IS NOT NULL THEN RAISE EXCEPTION 'Invalid encoding accepted'; END IF;
END $$;
ROLLBACK;
