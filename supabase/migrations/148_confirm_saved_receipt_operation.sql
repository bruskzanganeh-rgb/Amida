BEGIN;
CREATE FUNCTION public.confirm_saved_receipt_operation(p_user_id uuid,p_expense_id uuid,p_path text,p_url text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE expense public.expenses%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Server access required' USING ERRCODE='42501'; END IF;
 SELECT * INTO expense FROM public.expenses WHERE id=p_expense_id AND user_id=p_user_id;
 IF NOT FOUND OR expense.attachment_url IS DISTINCT FROM p_url OR p_url IS NULL OR p_path IS NULL OR p_path='' THEN
  RAISE EXCEPTION 'Saved receipt unavailable' USING ERRCODE='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.company_members WHERE user_id=p_user_id AND company_id=expense.company_id AND removed_at IS NULL) THEN
  RAISE EXCEPTION 'Active company required' USING ERRCODE='42501';
 END IF;
 -- Only a known failed/uncertain action may be reconciled here. A live action
 -- or an unlinked upload still needs separate investigation.
 UPDATE public.account_external_operations SET state='finished',updated_at=clock_timestamp()
 WHERE user_id=p_user_id AND company_id=expense.company_id AND kind='storage' AND state='uncertain'
 AND file_bucket='expenses' AND file_path=p_path;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.confirm_saved_receipt_operation(uuid,uuid,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_saved_receipt_operation(uuid,uuid,text,text) TO service_role;
COMMIT;
