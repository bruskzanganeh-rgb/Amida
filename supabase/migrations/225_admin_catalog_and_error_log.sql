BEGIN;

-- Clean installations need the same admin operations as upgraded installations.
GRANT SELECT ON public.instruments TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.instrument_categories TO authenticated;
CREATE POLICY amida_admin_manage_categories ON public.instrument_categories
  FOR ALL TO authenticated USING (public.is_admin(auth.uid())) WITH CHECK (public.is_admin(auth.uid()));

GRANT SELECT, DELETE ON public.client_errors TO authenticated;
CREATE POLICY amida_admin_read_errors ON public.client_errors
  FOR SELECT TO authenticated USING (public.is_admin(auth.uid()));
CREATE POLICY amida_admin_delete_errors ON public.client_errors
  FOR DELETE TO authenticated USING (public.is_admin(auth.uid()));

GRANT INSERT ON public.client_errors TO service_role;
GRANT INSERT, UPDATE, DELETE ON public.sponsors TO authenticated;

COMMIT;
