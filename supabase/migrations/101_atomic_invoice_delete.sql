BEGIN;
-- Invoker rights preserve the existing company RLS and table permissions.
-- Any failure rolls header, lines, links and gig status back together.
CREATE OR REPLACE FUNCTION public.delete_invoice_with_links(p_invoice_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
 cid uuid := public.get_user_company_id();
 legacy_gid uuid;
 gids uuid[];
 gid uuid;
 changed integer;
 needs_reset boolean;
BEGIN
 IF auth.uid() IS NULL OR cid IS NULL THEN
  RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501';
 END IF;
 SELECT gig_id INTO legacy_gid FROM public.invoices
 WHERE id=p_invoice_id AND company_id=cid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Invoice unavailable' USING ERRCODE='42501'; END IF;
 SELECT array_agg(DISTINCT id ORDER BY id) INTO gids FROM (
  SELECT gig_id AS id FROM public.invoice_gigs WHERE invoice_id=p_invoice_id
  UNION SELECT legacy_gid WHERE legacy_gid IS NOT NULL
 ) linked;
 FOREACH gid IN ARRAY COALESCE(gids,ARRAY[]::uuid[]) LOOP
  PERFORM 1 FROM public.gigs WHERE id=gid AND company_id=cid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Linked gig unavailable' USING ERRCODE='42501'; END IF;
 END LOOP;
 DELETE FROM public.invoice_lines WHERE invoice_id=p_invoice_id;
 DELETE FROM public.invoices WHERE id=p_invoice_id AND company_id=cid;
 GET DIAGNOSTICS changed = ROW_COUNT;
 IF changed<>1 THEN RAISE EXCEPTION 'Invoice was not deleted' USING ERRCODE='42501'; END IF;
 FOREACH gid IN ARRAY COALESCE(gids,ARRAY[]::uuid[]) LOOP
  IF NOT EXISTS(SELECT 1 FROM public.invoice_gigs WHERE gig_id=gid)
     AND NOT EXISTS(SELECT 1 FROM public.invoices WHERE gig_id=gid) THEN
   SELECT status IN ('invoiced','paid') INTO needs_reset FROM public.gigs WHERE id=gid;
   UPDATE public.gigs SET status='completed'
   WHERE id=gid AND company_id=cid AND status IN ('invoiced','paid');
   GET DIAGNOSTICS changed = ROW_COUNT;
   IF needs_reset AND changed<>1 THEN RAISE EXCEPTION 'Gig status not updated' USING ERRCODE='42501'; END IF;
  END IF;
 END LOOP;
 RETURN p_invoice_id;
END $$;
REVOKE ALL ON FUNCTION public.delete_invoice_with_links(uuid) FROM PUBLIC, anon;
-- Deletes remain restricted by company RLS. Required by this invoker function.
GRANT DELETE ON public.invoices, public.invoice_lines TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_invoice_with_links(uuid) TO authenticated;
COMMIT;
