-- Receipt retries supply a stable UUID instead of relying on the id default.
-- Grant only INSERT for that column; existing row-level policies still govern
-- creator/company access, and updates to identity remain prohibited.
GRANT INSERT (id) ON public.expenses TO authenticated;
