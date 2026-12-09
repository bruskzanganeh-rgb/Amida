-- Restore editing of the existing company profile form. The active-owner
-- UPDATE policy remains authoritative; members cannot update company details.
GRANT UPDATE (
  company_name, org_number, address, postal_code, city, email, phone,
  bank_account, bankgiro, iban, bic, bank_address, vat_registration_number,
  late_payment_interest_text, our_reference, invoice_bcc_email,
  base_currency, country_code
) ON public.companies TO authenticated;
