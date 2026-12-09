-- Existing company RLS remains authoritative for role and type management.
GRANT INSERT (name,sort_order) ON public.positions TO authenticated;
GRANT UPDATE (name,sort_order) ON public.positions TO authenticated;
GRANT DELETE ON public.positions TO authenticated;
GRANT UPDATE (name,name_en,vat_rate,color) ON public.gig_types TO authenticated;
GRANT DELETE ON public.gig_types TO authenticated;
-- Server-side API reads join gigs to the role's public id/name.
GRANT SELECT (id,name) ON public.positions TO service_role;
GRANT SELECT (gig_id,date) ON public.gig_dates TO service_role;
