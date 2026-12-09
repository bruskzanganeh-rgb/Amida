BEGIN;
GRANT SELECT (id, gig_id, file_name, file_path, file_size, file_type, category, uploaded_at, user_id)
  ON public.gig_attachments TO service_role;
GRANT INSERT (gig_id, company_id, user_id, file_name, file_path, file_size, file_type, category)
  ON public.gig_attachments TO service_role;
GRANT DELETE ON public.gig_attachments TO service_role;
COMMIT;
