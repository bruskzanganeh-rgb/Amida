-- Personal language and timezone are editable preferences.
-- Existing company_settings RLS restricts access to the signed-in user's row.
GRANT UPDATE (locale, timezone) ON public.company_settings TO authenticated;
