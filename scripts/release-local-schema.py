"""Replay schema into the dedicated local release database only, using psql.
Production data repair/seed migrations are deliberately excluded.
"""
from pathlib import Path
import hashlib, json, subprocess
root = Path(__file__).resolve().parents[1]
container = 'supabase_db_amida-release-20261204'
def sql(source):
    return subprocess.run(['docker','exec','-i',container,'psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-X','-q','--single-transaction'],input=source,text=True,capture_output=True)
excluded={'050_restore_deleted_gigs.sql','051_create_test_company.sql'}
setup=sql('CREATE SCHEMA IF NOT EXISTS release_test; CREATE TABLE IF NOT EXISTS release_test.applied (name text primary key, sha256 text not null);')
if setup.returncode: raise SystemExit(setup.stderr)
files=[root/'supabase/schema.sql']+sorted((root/'supabase/migrations').glob('[0-9]*.sql'))
for p in files:
    if p.name in excluded:
        print('EXCLUDED data-only:',p.name); continue
    # Legacy schema omits tentative, confirmed in generated Supabase types.
    if p.name == '007_response_deadline.sql':
        bridge=sql("ALTER TYPE gig_status ADD VALUE IF NOT EXISTS 'tentative';")
        if bridge.returncode: raise SystemExit(bridge.stderr)
    # Migration 015 renames this legacy column, absent from the base schema.
    if p.name == '015_multi_currency.sql':
        bridge=sql("ALTER TABLE expenses ADD COLUMN IF NOT EXISTS amount_sek NUMERIC(10,2);")
        if bridge.returncode: raise SystemExit(bridge.stderr)
    source=p.read_text()
    if p.name=='schema.sql':
        start=source.index('-- Insert default company settings')
        end=source.index('-- Create indexes',start)
        source=source[:start]+source[end:]
    digest=hashlib.sha256(source.encode()).hexdigest()
    check=subprocess.run(['docker','exec',container,'psql','-U','postgres','-d','postgres','-AtX','-c',f"SELECT sha256 FROM release_test.applied WHERE name='{p.name}'"],text=True,capture_output=True,check=True).stdout.strip()
    if check:
        if check!=digest: raise SystemExit('Previously applied file changed: '+p.name)
        continue
    result=sql(source)
    if result.returncode:
        print('FAILED:',p.name); print(result.stderr[-1800:]); raise SystemExit(1)
    result=sql(f"INSERT INTO release_test.applied VALUES ('{p.name}','{digest}');")
    if result.returncode: raise SystemExit(result.stderr)
    print('APPLIED:',p.name)

# Verified missing legacy definitions; local bootstrap only.
gap=root/".release-test/legacy-schema-gap.sql"
if gap.exists():
    result=sql(gap.read_text())
    if result.returncode: raise SystemExit(result.stderr)
    print("APPLIED: verified local legacy schema gap")
