-- Calendar feed uses per-date sessions and venue through a server-validated token.
GRANT SELECT(sessions,venue) ON public.gig_dates TO service_role;
