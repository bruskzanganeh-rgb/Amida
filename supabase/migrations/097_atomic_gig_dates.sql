BEGIN;
-- Invoker rights preserve the existing table/RLS permissions. One transaction
-- covers the parent and all dates; any error rolls the entire call back.
CREATE OR REPLACE FUNCTION public.save_gig_with_dates(p_id uuid, p_gig jsonb, p_dates jsonb)
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = public, pg_temp AS $$
DECLARE
  v public.gigs;
  saved_id uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_dates) IS DISTINCT FROM 'array' OR jsonb_array_length(p_dates) = 0 THEN
    RAISE EXCEPTION 'At least one date is required' USING ERRCODE = '22023';
  END IF;
  v := jsonb_populate_record(NULL::public.gigs, p_gig);
  IF p_id IS NOT NULL THEN
    UPDATE public.gigs SET
    client_id = v.client_id,
    gig_type_id = v.gig_type_id,
    position_id = v.position_id,
    date = v.date,
    start_date = v.start_date,
    end_date = v.end_date,
    total_days = v.total_days,
    fee = v.fee,
    travel_expense = v.travel_expense,
    currency = v.currency,
    fee_base = v.fee_base,
    travel_expense_base = v.travel_expense_base,
    exchange_rate = v.exchange_rate,
    venue = v.venue,
    project_name = v.project_name,
    notes = v.notes,
    invoice_notes = v.invoice_notes,
    status = v.status,
    response_deadline = v.response_deadline
    WHERE id = p_id RETURNING id INTO saved_id;
    IF saved_id IS NULL THEN
      RAISE EXCEPTION 'Gig unavailable or not editable' USING ERRCODE = '42501';
    END IF;
  ELSE
    INSERT INTO public.gigs (client_id, gig_type_id, position_id, date, start_date, end_date, total_days, fee, travel_expense, currency, fee_base, travel_expense_base, exchange_rate, venue, project_name, notes, invoice_notes, status, response_deadline)
    VALUES (v.client_id, v.gig_type_id, v.position_id, v.date, v.start_date, v.end_date, v.total_days, v.fee, v.travel_expense, v.currency, v.fee_base, v.travel_expense_base, v.exchange_rate, v.venue, v.project_name, v.notes, v.invoice_notes, v.status, v.response_deadline) RETURNING id INTO saved_id;
  END IF;
  DELETE FROM public.gig_dates WHERE gig_id = saved_id;
  INSERT INTO public.gig_dates (gig_id, date, schedule_text, sessions, venue)
  SELECT saved_id, d.date, d.schedule_text, COALESCE(d.sessions, '[]'::jsonb), d.venue
  FROM jsonb_to_recordset(p_dates) AS d(date date, schedule_text text, sessions jsonb, venue text);
  RETURN saved_id;
END;
$$;
REVOKE ALL ON FUNCTION public.save_gig_with_dates(uuid,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_gig_with_dates(uuid,jsonb,jsonb) TO authenticated;
COMMIT;
