-- Apply the complete visible company role order or none of it.
CREATE OR REPLACE FUNCTION public.reorder_positions(p_ids uuid[])
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path=public,pg_temp AS $$
DECLARE cid uuid; existing_ids uuid[]; changed integer;
BEGIN
 cid:=public.get_user_company_id();
 IF auth.uid() IS NULL OR cid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
 IF p_ids IS NULL OR cardinality(p_ids)=0 OR array_position(p_ids,NULL) IS NOT NULL
    OR cardinality(p_ids)<>(SELECT count(DISTINCT id) FROM unnest(p_ids) AS x(id)) THEN
  RAISE EXCEPTION 'Invalid role order' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(cid::text,114));
 PERFORM id FROM public.positions WHERE company_id=cid ORDER BY id FOR UPDATE;
 SELECT array_agg(id ORDER BY id) INTO existing_ids FROM public.positions WHERE company_id=cid;
 IF existing_ids IS DISTINCT FROM (SELECT array_agg(id ORDER BY id) FROM unnest(p_ids) AS x(id)) THEN
  RAISE EXCEPTION 'Role list changed; reload before reordering' USING ERRCODE='40001';
 END IF;
 UPDATE public.positions p SET sort_order=x.ordinality::integer
 FROM unnest(p_ids) WITH ORDINALITY AS x(id,ordinality)
 WHERE p.id=x.id AND p.company_id=cid;
 GET DIAGNOSTICS changed=ROW_COUNT;
 IF changed<>cardinality(p_ids) THEN RAISE EXCEPTION 'Incomplete role order' USING ERRCODE='40001'; END IF;
 RETURN changed;
END $$;
REVOKE ALL ON FUNCTION public.reorder_positions(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.reorder_positions(uuid[]) TO authenticated;
