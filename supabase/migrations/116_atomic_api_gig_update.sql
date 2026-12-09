-- Server-only API update: parent and date changes commit or roll back together.
CREATE OR REPLACE FUNCTION public.update_api_gig_with_dates(p_user_id uuid,p_id uuid,p_gig jsonb,p_dates date[] DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE cid uuid; v public.gigs; result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT company_id INTO cid FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL;
 IF cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 SELECT * INTO v FROM public.gigs WHERE id=p_id AND user_id=p_user_id AND company_id=cid FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Gig not found' USING ERRCODE='P0002'; END IF;
 v:=jsonb_populate_record(v,p_gig);
 IF (v.client_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM clients WHERE id=v.client_id AND company_id=cid))
 OR (v.gig_type_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM gig_types WHERE id=v.gig_type_id AND company_id=cid))
 OR (v.position_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM positions WHERE id=v.position_id AND company_id=cid)) THEN
  RAISE EXCEPTION 'Related records must belong to company' USING ERRCODE='42501';
 END IF;
 IF p_dates IS NOT NULL AND (cardinality(p_dates)=0 OR array_position(p_dates,NULL) IS NOT NULL OR cardinality(p_dates)<>(SELECT count(DISTINCT d) FROM unnest(p_dates) x(d))) THEN
  RAISE EXCEPTION 'Valid unique dates required' USING ERRCODE='22023';
 END IF;
 UPDATE public.gigs SET client_id=v.client_id, gig_type_id=v.gig_type_id, position_id=v.position_id, fee=v.fee, travel_expense=v.travel_expense, currency=v.currency, venue=v.venue, project_name=v.project_name, notes=v.notes, invoice_notes=v.invoice_notes, status=v.status, response_deadline=v.response_deadline WHERE id=p_id;
 IF p_dates IS NOT NULL THEN
  UPDATE public.gigs SET date=(SELECT min(d) FROM unnest(p_dates) x(d)) WHERE id=p_id;
  -- Keep unchanged rows including their times, venues and stable ids.
  DELETE FROM public.gig_dates WHERE gig_id=p_id AND NOT(date=ANY(p_dates));
  INSERT INTO public.gig_dates(gig_id,date,user_id)
   SELECT p_id,d,p_user_id FROM unnest(p_dates) x(d)
   WHERE NOT EXISTS(SELECT 1 FROM public.gig_dates WHERE gig_id=p_id AND date=d);
 END IF;
 SELECT to_jsonb(g)||jsonb_build_object(
  'client',(SELECT jsonb_build_object('id',id,'name',name) FROM public.clients WHERE id=g.client_id),
  'gig_type',(SELECT jsonb_build_object('id',id,'name',name) FROM public.gig_types WHERE id=g.gig_type_id),
  'position',(SELECT jsonb_build_object('id',id,'name',name) FROM public.positions WHERE id=g.position_id),
  'gig_dates',(SELECT jsonb_agg(jsonb_build_object('date',date) ORDER BY date) FROM public.gig_dates WHERE gig_id=g.id)
 ) INTO result FROM public.gigs g WHERE g.id=p_id;
 IF result IS NULL THEN RAISE EXCEPTION 'Updated gig unavailable'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.update_api_gig_with_dates(uuid,uuid,jsonb,date[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.update_api_gig_with_dates(uuid,uuid,jsonb,date[]) TO service_role;

-- Existing API deletion uses a server-validated key owner filter.
GRANT DELETE ON public.gigs TO service_role;

-- Date-summary cascade trigger runs with the server role, including on deletion.
GRANT UPDATE(start_date,end_date,total_days,updated_at) ON public.gigs TO service_role;
