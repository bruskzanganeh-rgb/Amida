BEGIN;
INSERT INTO account_deletion_receipts(token_hash,user_id,expires_at) VALUES
 (repeat('1',64),'a1880000-0000-4000-8000-000000000001',now()-interval '1 second'),
 (repeat('2',64),'a1880000-0000-4000-8000-000000000001',now()+interval '1 day');
INSERT INTO account_deletion_progress(user_id,step) VALUES('a1880000-0000-4000-8000-000000000001',0);
DO $$ DECLARE command text; schedule text; enabled boolean; BEGIN
 SELECT j.command,j.schedule,j.active INTO command,schedule,enabled FROM cron.job j WHERE jobname='expire-account-deletion-receipts';
 IF command IS NULL OR schedule<>'17 * * * *' OR enabled IS DISTINCT FROM true THEN RAISE EXCEPTION 'Cleanup schedule missing'; END IF;
 EXECUTE command;
 IF EXISTS(SELECT 1 FROM account_deletion_receipts WHERE token_hash=repeat('1',64)) THEN RAISE EXCEPTION 'Expired receipt remains'; END IF;
 IF NOT EXISTS(SELECT 1 FROM account_deletion_receipts WHERE token_hash=repeat('2',64)) THEN RAISE EXCEPTION 'Valid receipt removed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM account_deletion_progress WHERE user_id='a1880000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'Recovery journal removed'; END IF;
 EXECUTE command;
 IF NOT EXISTS(SELECT 1 FROM account_deletion_receipts WHERE token_hash=repeat('2',64)) THEN RAISE EXCEPTION 'Repeat cleanup changed live receipt'; END IF;
END $$;
ROLLBACK;
