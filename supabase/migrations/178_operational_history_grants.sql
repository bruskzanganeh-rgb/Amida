-- Restore only the operations used by server-side history writers/readers.
-- Service credentials remain server-only; no browser access to admin logs.
BEGIN;
GRANT SELECT ON public.activity_events, public.ai_usage_logs,
  public.user_sessions, public.sponsor_impressions, public.audit_logs TO service_role;
GRANT INSERT(user_id,event_type,entity_type,entity_id,metadata,ip_address,user_agent)
  ON public.activity_events TO service_role;
GRANT INSERT(usage_type,model,input_tokens,output_tokens,estimated_cost_usd,user_id,metadata)
  ON public.ai_usage_logs TO service_role;
GRANT INSERT(user_id,ip_address,user_agent) ON public.user_sessions TO service_role;
GRANT UPDATE(last_active_at,ended_at) ON public.user_sessions TO service_role;

-- App/PDF sponsor impressions use caller auth, not service credentials.
DROP POLICY IF EXISTS "Users own their impressions" ON public.sponsor_impressions;
CREATE POLICY "Record own accessible sponsor impression" ON public.sponsor_impressions
  FOR INSERT TO authenticated WITH CHECK (
    user_id = auth.uid() AND
    (invoice_id IS NULL OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id))
  );
GRANT INSERT(sponsor_id,user_id,invoice_id,impression_type)
  ON public.sponsor_impressions TO authenticated;
COMMIT;
