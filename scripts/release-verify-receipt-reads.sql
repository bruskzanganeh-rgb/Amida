-- Use the same trusted origin as the pre-upgrade capture.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ;
\ir release-collect-receipt-reads.sql
DO $verify$
DECLARE missing bigint; added bigint;
BEGIN
  SELECT count(*) INTO missing FROM (
    TABLE receipt_release_baseline.prior_reads EXCEPT TABLE pg_temp.prior_receipt_reads
  ) differences;
  SELECT count(*) INTO added FROM (
    TABLE pg_temp.prior_receipt_reads EXCEPT TABLE receipt_release_baseline.prior_reads
  ) differences;
  IF missing <> 0 OR added <> 0 THEN
    RAISE EXCEPTION 'Receipt access changed: % missing, % added. Review before publishing.', missing, added;
  END IF;
END
$verify$;
DO $verify$
DECLARE missing bigint; added bigint;
BEGIN
  SELECT count(*) INTO missing FROM (
    TABLE receipt_release_baseline.document_reads EXCEPT TABLE pg_temp.prior_document_reads
  ) differences;
  SELECT count(*) INTO added FROM (
    TABLE pg_temp.prior_document_reads EXCEPT TABLE receipt_release_baseline.document_reads
  ) differences;
  IF missing <> 0 OR added <> 0 THEN
    RAISE EXCEPTION 'Document access changed: % missing, % added. Review before publishing.', missing, added;
  END IF;
END
$verify$;
DO $verify$
DECLARE missing bigint; added bigint;
BEGIN
  SELECT count(*) INTO missing FROM (
    TABLE receipt_release_baseline.gig_reads EXCEPT TABLE pg_temp.prior_gig_reads
  ) differences;
  SELECT count(*) INTO added FROM (
    TABLE pg_temp.prior_gig_reads EXCEPT TABLE receipt_release_baseline.gig_reads
  ) differences;
  IF missing <> 0 OR added <> 0 THEN
    RAISE EXCEPTION 'Gig attachment access changed: % missing, % added. Review before publishing.', missing, added;
  END IF;
END
$verify$;
COMMIT;
