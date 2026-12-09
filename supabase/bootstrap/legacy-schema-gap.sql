-- Fresh-install bridge for omissions in legacy schema.sql.
-- Verified against source schema catalog on 2026-12-04.
-- This is not a production migration; replay before migration 083.
BEGIN;
ALTER TABLE public."clients" ADD COLUMN IF NOT EXISTS "email" text;
ALTER TABLE public."clients" ADD COLUMN IF NOT EXISTS "reference_person" text;
ALTER TABLE public."company_settings" ADD COLUMN IF NOT EXISTS "vat_registration_number" text;
ALTER TABLE public."company_settings" ADD COLUMN IF NOT EXISTS "late_payment_interest_text" text DEFAULT 'Efter förfallodagen debiteras dröjsmålsränta med 10%'::text;
ALTER TABLE public."company_settings" ADD COLUMN IF NOT EXISTS "show_logo_on_invoice" boolean DEFAULT true;
ALTER TABLE public."company_settings" ADD COLUMN IF NOT EXISTS "our_reference" text;
ALTER TABLE public."expenses" ADD COLUMN IF NOT EXISTS "currency" text DEFAULT 'SEK'::text;
ALTER TABLE public."expenses" ADD COLUMN IF NOT EXISTS "subtotal" numeric(10,2);
ALTER TABLE public."expenses" ADD COLUMN IF NOT EXISTS "vat_rate" integer DEFAULT 25;
ALTER TABLE public."expenses" ADD COLUMN IF NOT EXISTS "vat_amount" numeric(10,2);
ALTER TABLE public."gigs" ADD COLUMN IF NOT EXISTS "project_name" text;
ALTER TABLE public."gigs" ADD COLUMN IF NOT EXISTS "invoice_notes" text;
ALTER TABLE public."invoice_lines" ADD COLUMN IF NOT EXISTS "vat_rate" numeric(5,2) DEFAULT 25;
ALTER TABLE public."invoices" ADD COLUMN IF NOT EXISTS "reference_person_override" text;
ALTER TABLE public."invoices" ADD COLUMN IF NOT EXISTS "notes" text;
COMMIT;
