BEGIN;
CREATE FUNCTION public.wait_for_owner_cutover_before_deletion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('user:'||NEW.user_id::text,138));
 IF EXISTS(SELECT FROM public.business_owner_offers WHERE NEW.user_id IN(owner_id,successor_id) AND prepared_subscription IS NOT NULL) THEN
   RAISE EXCEPTION 'Finish the pending transfer before starting account deletion';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER wait_for_owner_cutover BEFORE INSERT ON public.account_deletion_progress
FOR EACH ROW EXECUTE FUNCTION public.wait_for_owner_cutover_before_deletion();
COMMIT;
