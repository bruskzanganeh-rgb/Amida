BEGIN;
-- Roles are managed inside a company. An unrelated company's role must not
-- prevent onboarding or creation of an identically named role.
ALTER TABLE public.positions DROP CONSTRAINT positions_name_key;
ALTER TABLE public.positions ADD CONSTRAINT positions_company_name_key UNIQUE(company_id,name);
-- Preserve the existing uniqueness of legacy rows with no company.
CREATE UNIQUE INDEX positions_legacy_name_key ON public.positions(name) WHERE company_id IS NULL;
COMMIT;
