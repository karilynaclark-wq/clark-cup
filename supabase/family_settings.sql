-- ══════════════════════════════════════════════════════════════════
-- The last few things that were true of the Clarks and nobody else.
--
-- Three of them were baked into the code, so another family inherited
-- our weekly call, our photo-contest prize and our list of names:
--
--   call_day / call_time / call_tz
--     The weekly family call. NULL means the family doesn't hold one,
--     which is the assumption for everybody but us -- the home page
--     then shows no call card and the Sunday push skips them. Seeded
--     for The Clarks with what the code used to hardcode.
--
--   contest_points
--     What winning the week's photo contest pays. Was a literal 100 in
--     send-push.
--
--   household
--     Who the weekly Knowledge question may be asked about, in the
--     order they come round. NULL means "whoever is in the family",
--     worked out from profiles. The Clarks need it set, because Dad is
--     in the rotation and has no account.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE families
  ADD COLUMN IF NOT EXISTS call_day       SMALLINT,          -- 0 = Sunday
  ADD COLUMN IF NOT EXISTS call_time      TIME,
  ADD COLUMN IF NOT EXISTS call_tz        TEXT,
  ADD COLUMN IF NOT EXISTS contest_points INT  NOT NULL DEFAULT 100,
  ADD COLUMN IF NOT EXISTS household      JSONB;

-- A day outside 0-6 would quietly stop the push firing, so say so.
ALTER TABLE families DROP CONSTRAINT IF EXISTS families_call_day_range;
ALTER TABLE families ADD  CONSTRAINT families_call_day_range
  CHECK (call_day IS NULL OR call_day BETWEEN 0 AND 6);

-- A call needs all three or none: a time with no zone is an hour that
-- means something different to each person reading it.
ALTER TABLE families DROP CONSTRAINT IF EXISTS families_call_complete;
ALTER TABLE families ADD  CONSTRAINT families_call_complete
  CHECK (num_nulls(call_day, call_time, call_tz) IN (0, 3));

UPDATE families
   SET call_day  = 0,
       call_time = '10:00',
       call_tz   = 'America/Chicago'
 WHERE name = 'The Clarks';

UPDATE families
   SET household = '["Dad","Mom","Kelly","Kris","Kari","Kyle"]'::jsonb
 WHERE name = 'The Clarks';

-- ── Check ─────────────────────────────────────────────────────────
-- SELECT name, call_day, call_time, call_tz, contest_points, household
--   FROM families ORDER BY created_at;
