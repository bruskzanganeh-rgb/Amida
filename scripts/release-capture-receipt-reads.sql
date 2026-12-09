-- Run once before migrations while writes are suspended. A second capture
-- must fail rather than overwrite the original reader list after a restart.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ;
CREATE SCHEMA receipt_release_baseline;
REVOKE ALL ON SCHEMA receipt_release_baseline FROM PUBLIC, anon, authenticated, service_role;
\ir release-collect-receipt-reads.sql
CREATE TABLE receipt_release_baseline.prior_reads AS TABLE pg_temp.prior_receipt_reads;
REVOKE ALL ON receipt_release_baseline.prior_reads FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE receipt_release_baseline.document_reads AS TABLE pg_temp.prior_document_reads;
REVOKE ALL ON receipt_release_baseline.document_reads FROM PUBLIC, anon, authenticated, service_role;
CREATE TABLE receipt_release_baseline.gig_reads AS TABLE pg_temp.prior_gig_reads;
REVOKE ALL ON receipt_release_baseline.gig_reads FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
