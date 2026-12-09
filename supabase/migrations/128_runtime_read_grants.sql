-- Explicit reads required by the app. A schema-only install did not inherit
-- Supabase dashboard grants or the local test bootstrap's manual repairs.
-- Row policies remain the authority for tenant/private-gig/admin visibility.
BEGIN;
DO $$
DECLARE relation_name text;
BEGIN
  FOREACH relation_name IN ARRAY ARRAY[
    'admin_users','clients','companies','company_documents','company_members',
    'company_settings','expenses','gig_attachments','gig_dates','gig_types',
    'gigs','invoice_gigs','invoice_lines','invoices','platform_config','positions',
    'sponsors','subscriptions','usage_tracking','user_categories'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public' AND c.relname=relation_name AND c.relrowsecurity
    ) THEN
      RAISE EXCEPTION 'Runtime read grant requires RLS on public.%', relation_name;
    END IF;
  END LOOP;
END;
$$;
GRANT SELECT ON public.admin_users, public.clients, public.companies,
  public.company_documents, public.company_members, public.company_settings,
  public.expenses, public.gig_attachments, public.gig_dates, public.gig_types,
  public.gigs, public.invoice_gigs, public.invoice_lines, public.invoices,
  public.platform_config, public.positions, public.sponsors, public.subscriptions,
  public.usage_tracking, public.user_categories TO authenticated;

-- Server routes: API-key validation, membership, receipt/PDF/export reads,
-- account setup, provider configuration and verified billing state.
-- No credentials or server-only rows are granted to anon/authenticated here.
GRANT SELECT ON public.api_keys, public.company_documents, public.company_members,
  public.company_settings, public.expenses, public.gigs, public.invoices,
  public.platform_config, public.subscriptions TO service_role;
GRANT SELECT (id, base_currency, gig_visibility) ON public.companies TO service_role;
COMMIT;
