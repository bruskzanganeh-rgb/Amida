-- API-key management is personal. Existing auth.uid() = user_id policies
-- continue to control reading, creating and revoking keys.
-- Listing does not need the stored hash.
GRANT SELECT (id,name,key_prefix,scopes,created_at,last_used_at,is_active)
  ON public.api_keys TO authenticated;
GRANT INSERT (name,key_hash,key_prefix,scopes) ON public.api_keys TO authenticated;
GRANT DELETE ON public.api_keys TO authenticated;
-- The form intentionally does not choose an owner. Assign it from the session.
ALTER TABLE public.api_keys ALTER COLUMN user_id SET DEFAULT auth.uid();
