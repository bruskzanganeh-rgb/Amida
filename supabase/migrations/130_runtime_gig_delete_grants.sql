-- save_gig_with_dates atomically replaces child dates; the UI also retains
-- deletion of gigs/drafts. These DELETE grants remain constrained by RLS.
BEGIN;
DO $$ BEGIN
 IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.gigs'::regclass)
 OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid='public.gig_dates'::regclass) THEN
  RAISE EXCEPTION 'Gig deletion grants require active RLS';
 END IF;
END $$;
GRANT DELETE ON public.gigs, public.gig_dates TO authenticated;
COMMIT;
