-- Gig status automation: the database keeps gig status in sync, regardless of
-- which code path (UI, v1 API, import, revisor) changes an invoice.
--
-- 1. Invoice status -> linked gigs: paid => gigs paid; leaving paid => gigs back to invoiced.
-- 2. Past accepted gigs are marked completed automatically (hourly, per user timezone).
-- Backfill for all companies approved by the owner (2026-10-11).

-- ---------------------------------------------------------------------------
-- 1. Invoice -> gig status sync
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sync_gig_status_from_invoice()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'paid' THEN
    UPDATE gigs SET status = 'paid'
    WHERE status <> 'paid'
      AND (id IN (SELECT gig_id FROM invoice_gigs WHERE invoice_id = NEW.id) OR id = NEW.gig_id);
  ELSIF OLD.status = 'paid' THEN
    -- Un-paid: revert gigs unless another paid invoice still covers them
    UPDATE gigs g SET status = 'invoiced'
    WHERE g.status = 'paid'
      AND (g.id IN (SELECT gig_id FROM invoice_gigs WHERE invoice_id = NEW.id) OR g.id = NEW.gig_id)
      AND NOT EXISTS (
        SELECT 1 FROM invoices i
        LEFT JOIN invoice_gigs ig ON ig.invoice_id = i.id
        WHERE i.id <> NEW.id AND i.status = 'paid' AND (ig.gig_id = g.id OR i.gig_id = g.id)
      );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sync_gig_status_from_invoice ON invoices;
CREATE TRIGGER sync_gig_status_from_invoice
  AFTER UPDATE OF status ON invoices
  FOR EACH ROW EXECUTE FUNCTION public.sync_gig_status_from_invoice();

-- Backfill: gigs whose invoice is already paid
UPDATE gigs g SET status = 'paid'
WHERE g.status IN ('completed', 'invoiced')
  AND EXISTS (
    SELECT 1 FROM invoices i
    LEFT JOIN invoice_gigs ig ON ig.invoice_id = i.id
    WHERE i.status = 'paid' AND (ig.gig_id = g.id OR i.gig_id = g.id)
  );

-- ---------------------------------------------------------------------------
-- 2. Auto-complete past accepted gigs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_past_gigs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  n integer;
BEGIN
  WITH tz AS (
    SELECT g.id,
      COALESCE((SELECT max(d.date) FROM gig_dates d WHERE d.gig_id = g.id), g.end_date, (g.date AT TIME ZONE 'UTC')::date) AS last_day,
      COALESCE(
        (SELECT cs.timezone FROM company_settings cs
         WHERE cs.user_id = g.user_id AND cs.timezone IN (SELECT name FROM pg_timezone_names)
         LIMIT 1),
        'Europe/Stockholm'
      ) AS zone
    FROM gigs g
    WHERE g.status = 'accepted'
  )
  UPDATE gigs g SET status = 'completed'
  FROM tz
  WHERE g.id = tz.id
    AND tz.last_day < (now() AT TIME ZONE tz.zone)::date;

  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_past_gigs() FROM PUBLIC, anon, authenticated;

CREATE EXTENSION IF NOT EXISTS pg_cron;

SELECT cron.unschedule('complete-past-gigs')
WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'complete-past-gigs');

SELECT cron.schedule('complete-past-gigs', '5 * * * *', 'SELECT public.complete_past_gigs()');

-- Run once now
SELECT public.complete_past_gigs() AS gigs_completed;
