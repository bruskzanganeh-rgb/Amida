-- Aggregate only. No recipients, message content or request identifiers are returned.
BEGIN TRANSACTION READ ONLY;
WITH attempted AS (
  SELECT kind, first_attempt_at,
    (payload->'tags' @> jsonb_build_array(
      jsonb_build_object('name', 'amida_dispatch', 'value', id::text)
    )) IS TRUE AS has_matching_tag
  FROM public.invoice_mail_dispatches
  WHERE state IN ('prepared', 'sending') AND first_attempt_at IS NOT NULL
)
SELECT kind, count(*) AS unresolved_attempts,
  count(*) FILTER (WHERE NOT has_matching_tag) AS without_matching_tag,
  count(*) FILTER (WHERE NOT has_matching_tag
    AND first_attempt_at <= now() - interval '23 hours') AS older_without_matching_tag
FROM attempted
GROUP BY kind
ORDER BY kind;
COMMIT;
