BEGIN;
-- Historical schema used this name; migration 016 only dropped "Allow all".
DROP POLICY IF EXISTS "Allow all for authenticated users" ON public.gigs;
DROP POLICY "Company gig_dates access" ON public.gig_dates;
CREATE POLICY "Company gig_dates access" ON public.gig_dates
FOR ALL TO authenticated
USING (company_id = public.get_user_company_id() AND EXISTS
  (SELECT 1 FROM public.gigs g WHERE g.id = gig_dates.gig_id AND g.company_id = gig_dates.company_id))
WITH CHECK (company_id = public.get_user_company_id() AND EXISTS
  (SELECT 1 FROM public.gigs g WHERE g.id = gig_dates.gig_id AND g.company_id = gig_dates.company_id));
DROP POLICY "Company gig_attachments access" ON public.gig_attachments;
CREATE POLICY "Company gig_attachments access" ON public.gig_attachments
FOR ALL TO authenticated
USING (company_id = public.get_user_company_id() AND EXISTS
  (SELECT 1 FROM public.gigs g WHERE g.id = gig_attachments.gig_id AND g.company_id = gig_attachments.company_id))
WITH CHECK (company_id = public.get_user_company_id() AND EXISTS
  (SELECT 1 FROM public.gigs g WHERE g.id = gig_attachments.gig_id AND g.company_id = gig_attachments.company_id));
COMMIT;
