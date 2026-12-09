-- API-key identity is verified by the server before this service-only call.
-- Parent, dates and returned representation are built in one transaction.
CREATE OR REPLACE FUNCTION public.create_api_gig_with_dates(p_user_id uuid,p_gig jsonb,p_dates date[])
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE cid uuid; gid uuid; v public.gigs; first_date date; last_date date; result jsonb;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN
  RAISE EXCEPTION 'Server access required' USING ERRCODE='42501';
 END IF;
 SELECT company_id INTO cid FROM public.company_members WHERE user_id=p_user_id AND removed_at IS NULL;
 IF cid IS NULL THEN RAISE EXCEPTION 'Active membership required' USING ERRCODE='42501'; END IF;
 IF p_dates IS NULL OR cardinality(p_dates)=0 OR array_position(p_dates,NULL) IS NOT NULL THEN
  RAISE EXCEPTION 'At least one valid date required' USING ERRCODE='22023';
 END IF;
 SELECT min(d),max(d) INTO first_date,last_date FROM unnest(p_dates) AS x(d);
 v:=jsonb_populate_record(NULL::public.gigs,p_gig);
 gid:=public.create_gig(
  p_user_id=>p_user_id,p_company_id=>cid,p_date=>first_date,p_gig_type_id=>v.gig_type_id,
  p_status=>v.status,p_client_id=>v.client_id,p_venue=>v.venue,p_fee=>v.fee,p_currency=>v.currency,
  p_project_name=>v.project_name,p_notes=>v.notes,p_position_id=>v.position_id,
  p_start_date=>first_date,p_end_date=>last_date,p_travel_expense=>v.travel_expense,
  p_response_deadline=>v.response_deadline,p_invoice_notes=>v.invoice_notes);
 INSERT INTO public.gig_dates(gig_id,date,user_id) SELECT gid,d,p_user_id FROM unnest(p_dates) AS x(d);
 SELECT to_jsonb(g)||jsonb_build_object(
  'client',(SELECT jsonb_build_object('id',id,'name',name) FROM public.clients WHERE id=g.client_id),
  'gig_type',(SELECT jsonb_build_object('id',id,'name',name) FROM public.gig_types WHERE id=g.gig_type_id),
  'position',(SELECT jsonb_build_object('id',id,'name',name) FROM public.positions WHERE id=g.position_id),
  'gig_dates',(SELECT jsonb_agg(jsonb_build_object('date',date) ORDER BY date) FROM public.gig_dates WHERE gig_id=g.id)
 ) INTO result FROM public.gigs g WHERE g.id=gid;
 IF result IS NULL THEN RAISE EXCEPTION 'Created gig unavailable'; END IF;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.create_api_gig_with_dates(uuid,jsonb,date[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.create_api_gig_with_dates(uuid,jsonb,date[]) TO service_role;
