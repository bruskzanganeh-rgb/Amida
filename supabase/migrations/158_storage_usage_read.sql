BEGIN;
-- Storage accounting reads sizes and ownership, never attachment contents.
GRANT SELECT(file_size,user_id) ON public.gig_attachments TO service_role;
COMMIT;
