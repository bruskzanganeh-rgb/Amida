BEGIN;
-- Pure path normalization, used under the caller's existing expense row policy.
GRANT EXECUTE ON FUNCTION public.receipt_reference_key(text) TO authenticated;

ALTER POLICY exp_select ON storage.objects USING (
  bucket_id = 'expenses' AND EXISTS (
    SELECT FROM public.expenses e WHERE e.company_id = public.get_user_company_id()
    AND public.receipt_reference_key(e.attachment_url) = storage.objects.name
  )
);
ALTER POLICY exp_update ON storage.objects USING (
  bucket_id = 'expenses' AND EXISTS (
    SELECT FROM public.expenses e WHERE e.company_id = public.get_user_company_id()
    AND public.receipt_reference_key(e.attachment_url) = storage.objects.name
  )
);
ALTER POLICY exp_delete ON storage.objects USING (
  bucket_id = 'expenses' AND EXISTS (
    SELECT FROM public.expenses e WHERE e.company_id = public.get_user_company_id()
    AND public.receipt_reference_key(e.attachment_url) = storage.objects.name
  )
);
COMMIT;
