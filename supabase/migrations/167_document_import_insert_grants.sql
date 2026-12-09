-- Restore the existing import's insert fields on schema-only installations.
-- company_id and user_id remain server-derived defaults; existing RLS applies.
GRANT INSERT(file_name,file_path,file_size,file_type,category,description,document_date)
 ON public.company_documents TO authenticated;
