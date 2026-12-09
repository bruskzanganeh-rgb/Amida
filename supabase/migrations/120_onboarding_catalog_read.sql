-- The existing authenticated-only RLS policy still controls catalog reads.
-- Explicit privilege is required on fresh databases without dashboard grants.
GRANT SELECT ON TABLE public.instrument_categories TO authenticated;
