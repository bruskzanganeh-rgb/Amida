-- Optional address that receives a hidden copy (BCC) of every invoice/reminder email
ALTER TABLE companies ADD COLUMN IF NOT EXISTS invoice_bcc_email TEXT;
