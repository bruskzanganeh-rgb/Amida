CREATE OR REPLACE FUNCTION public.audit_trigger_func()
RETURNS TRIGGER AS $$
DECLARE
  rec_id TEXT;
  changed TEXT[];
  uid UUID;
  old_json JSONB;
  new_json JSONB;
BEGIN
  -- Build JSONB from old/new records
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    old_json := to_jsonb(OLD);
  END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    new_json := to_jsonb(NEW);
  END IF;

  -- Get record ID
  IF TG_OP = 'DELETE' THEN
    rec_id := (old_json->>'id');
    uid := CASE WHEN old_json ? 'user_id' THEN (old_json->>'user_id')::UUID ELSE NULL END;
  ELSE
    rec_id := (new_json->>'id');
    uid := CASE WHEN new_json ? 'user_id' THEN (new_json->>'user_id')::UUID ELSE NULL END;
  END IF;

  -- Calculate changed fields for updates
  IF TG_OP = 'UPDATE' THEN
    SELECT array_agg(key) INTO changed
    FROM jsonb_each(new_json) AS n(key, value)
    WHERE n.value IS DISTINCT FROM (old_json->n.key);
  END IF;

  INSERT INTO public.audit_logs (table_name, record_id, action, old_data, new_data, changed_fields, user_id)
  VALUES (
    TG_TABLE_NAME,
    COALESCE(rec_id, 'unknown'),
    TG_OP,
    old_json,
    new_json,
    changed,
    uid
  );

  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''; 
