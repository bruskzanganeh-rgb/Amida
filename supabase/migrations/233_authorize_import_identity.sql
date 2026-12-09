BEGIN;
CREATE TABLE public.import_identity_authorizations (
  id uuid NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (item_type IN ('company_documents','expenses','invoices')),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (id, fingerprint)
);
CREATE INDEX ON public.import_identity_authorizations (expires_at);
ALTER TABLE public.import_identity_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.import_identity_authorizations FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION public.authorize_import_identity(p_id uuid, p_fingerprint text, p_user uuid, p_company uuid, p_table text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.import_identity_authorizations WHERE expires_at <= now();
  INSERT INTO public.import_identity_authorizations AS a
    (id, fingerprint, user_id, company_id, item_type, expires_at)
  VALUES (p_id, p_fingerprint, p_user, p_company, p_table, now() + interval '10 minutes')
  ON CONFLICT (id, fingerprint) DO UPDATE SET expires_at = excluded.expires_at
    WHERE a.user_id = excluded.user_id AND a.company_id = excluded.company_id AND a.item_type = excluded.item_type;
END $$;
REVOKE ALL ON FUNCTION public.authorize_import_identity(uuid,text,uuid,uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.authorize_import_identity(uuid,text,uuid,uuid,text) TO service_role;

CREATE OR REPLACE FUNCTION public.claim_import_item_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.import_fingerprint IS NULL THEN RETURN NEW; END IF;
  DELETE FROM public.import_identity_authorizations
    WHERE id = NEW.id AND fingerprint = NEW.import_fingerprint AND user_id = NEW.user_id
      AND company_id = NEW.company_id AND item_type = TG_TABLE_NAME AND expires_at > now();
  IF NOT FOUND THEN RAISE EXCEPTION 'Import authorization required' USING ERRCODE = '42501'; END IF;
  INSERT INTO public.import_item_identities(id,user_id,company_id,item_type,fingerprint)
    VALUES(NEW.id,NEW.user_id,NEW.company_id,TG_TABLE_NAME,NEW.import_fingerprint);
  RETURN NEW;
END $$;
COMMIT;
