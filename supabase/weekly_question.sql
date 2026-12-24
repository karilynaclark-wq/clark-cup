-- ══════════════════════════════════════════════════════════════════
-- Family Cup: Wednesday's reminder to answer the weekly question
--
-- 5pm in each person's own time zone, by push and email. Cron wakes
-- hourly and the send-push function decides who it is 5pm for. The 3,4
-- is Wednesday and Thursday in UTC, because Wednesday 5pm in the US
-- west and Hawaii is already Thursday there.
--
-- Deploy the send-push function before running this. Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

-- The cron secret is lifted out of an existing job rather than pasted
-- in, so it is never handled by hand.
DO $do$
DECLARE s TEXT;
BEGIN
  SELECT (regexp_match(command, $re$x-cron-secret'\s*,\s*'([^']+)'$re$))[1]
    INTO s FROM cron.job WHERE jobname = 'familycup-points';
  IF s IS NULL THEN RAISE EXCEPTION 'could not read cron secret'; END IF;
  PERFORM cron.unschedule('familycup-weekly-question')
    WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'familycup-weekly-question');
  PERFORM cron.schedule('familycup-weekly-question', '0 * * * 3,4', format($fmt$
  SELECT net.http_post(
    url     := 'https://tdprtdazqneazisdpqls.functions.supabase.co/send-push',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret',%L),
    body    := jsonb_build_object('job', 'weekly_question'));
  $fmt$, s));
END
$do$;

-- Check:
SELECT jobname, schedule, active FROM cron.job WHERE jobname = 'familycup-weekly-question';
