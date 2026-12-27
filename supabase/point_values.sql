-- ══════════════════════════════════════════════════════════════════
-- A family sets its own rates
--
-- The evergreen earners were each worth whatever was written into the
-- trigger that awards them: 50 for the family record, 10 for adding an
-- event, 5 for a photo. One family's idea of what a memory is worth is
-- not another's, and the Points & How to Earn page offers to change
-- them, so the numbers have to live somewhere a family can reach.
--
-- families.point_values holds only what a family has changed. A key
-- that is absent means the default still applies, so an untouched
-- family behaves exactly as before and nothing needs backfilling.
--
-- The photo contest keeps its own families.contest_points column from
-- the multi-family work. It is settled in the push function rather
-- than a trigger, and moving it here would be churn for its own sake.
--
-- Existing point_submissions rows are left alone: a rate change applies
-- to what happens next, not to what people already earned.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE families ADD COLUMN IF NOT EXISTS point_values JSONB;

-- The one place a rate is resolved. A family's own value wins; failing
-- that the default passed in. Nulls, blanks and junk fall back rather
-- than awarding zero, and a rate is clamped to 0-1000 so a typo in the
-- app cannot mint a million points.
--
-- Written out long rather than as one COALESCE because GREATEST and
-- LEAST ignore nulls in Postgres: GREATEST(0, NULL) is 0, not NULL, so
-- a clamp wrapped around an unset rate would award zero and the
-- fallback would never be reached.
CREATE OR REPLACE FUNCTION point_value(fam UUID, key TEXT, fallback INT)
RETURNS INT AS $$
DECLARE
  raw TEXT;
BEGIN
  SELECT NULLIF(btrim(f.point_values ->> key), '') INTO raw
    FROM families f WHERE f.id = fam;

  -- Unset, or not a plain number: the default stands.
  IF raw IS NULL OR raw !~ '^[0-9]+$' THEN
    RETURN fallback;
  END IF;

  RETURN LEAST(1000, GREATEST(0, raw::INT));
END;
$$ LANGUAGE plpgsql STABLE;

-- ── The family record: memories, knowledge, weekly answers ─────────
CREATE OR REPLACE FUNCTION memory_points() RETURNS TRIGGER AS $$
DECLARE
  rate INT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM point_submissions WHERE source_id = OLD.id;
    RETURN OLD;
  END IF;
  IF NEW.created_by IS NOT NULL
     AND NEW.source = 'app' AND NEW.event_id IS NULL THEN
    rate := point_value(NEW.family_id, 'record', 50);
    INSERT INTO point_submissions (user_id, family_id, category, custom_name, points, source_id)
    VALUES (
      NEW.created_by, NEW.family_id,
      CASE
        WHEN NEW.from_ask            THEN 'weekly_answer'
        WHEN NEW.kind = 'knowledge'  THEN 'knowledge_added'
        ELSE 'memory_added'
      END,
      CASE
        WHEN NEW.from_ask            THEN 'Answered the week''s question'
        WHEN NEW.kind = 'knowledge'  THEN 'Added to the family record'
        ELSE 'Added a memory'
      END,
      rate, NEW.id)
    ON CONFLICT (source_id) WHERE source_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── A photo on a memory or an event ───────────────────────────────
CREATE OR REPLACE FUNCTION photo_points() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM point_submissions WHERE source_id = OLD.id;
    RETURN OLD;
  END IF;
  IF NEW.created_by IS NOT NULL THEN
    INSERT INTO point_submissions (user_id, family_id, category, custom_name, points, source_id)
    VALUES (NEW.created_by, NEW.family_id, 'event_photo', 'Added a photo',
            point_value(NEW.family_id, 'photo', 5), NEW.id)
    ON CONFLICT (source_id) WHERE source_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── Adding a calendar event ───────────────────────────────────────
-- Carried over from skip_recurring.sql unchanged but for the rate, so
-- the recurring-fixture rule and the memory it writes stay as they are.
CREATE OR REPLACE FUNCTION event_becomes_memory() RETURNS TRIGGER AS $$
DECLARE
  fam  UUID;
  whom TEXT;
BEGIN
  SELECT family_id INTO fam FROM profiles WHERE id = NEW.created_by;
  IF fam IS NULL THEN
    SELECT family_id INTO fam FROM profiles WHERE id = NEW.profile_id;
  END IF;
  IF fam IS NULL THEN RETURN NEW; END IF;

  -- Points for adding it either way; a memory only if it is a one-off.
  IF NEW.created_by IS NOT NULL THEN
    INSERT INTO point_submissions (user_id, family_id, category, custom_name, points, source_id)
    VALUES (NEW.created_by, fam, 'event_added', 'Added ' || NEW.name, point_value(fam, 'event', 10), NEW.id)
    ON CONFLICT (source_id) WHERE source_id IS NOT NULL DO NOTHING;
  END IF;

  IF is_recurring_fixture(NEW.name) THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(NULLIF(btrim(first_name), ''), username)
    INTO whom FROM profiles WHERE id = NEW.profile_id;

  INSERT INTO memories (family_id, body, happened_on, people, source, kind, event_id, created_by)
  VALUES (
    fam,
    NEW.name || ', ' || COALESCE(NEW.date_label, to_char(NEW.event_date, 'FMDD Month YYYY'))
      || '.' || CASE WHEN whom IS NULL THEN '' ELSE ' For ' || whom || '.' END,
    NEW.event_date,
    CASE WHEN whom IS NULL THEN '{}'::text[] ELSE ARRAY[whom] END,
    'app', 'memory', NEW.id, NEW.created_by
  )
  ON CONFLICT (event_id) WHERE event_id IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── Check ─────────────────────────────────────────────────────────
-- SELECT point_value(id, 'record', 50) AS record,
--        point_value(id, 'photo', 5)   AS photo,
--        point_value(id, 'event', 10)  AS event,
--        contest_points
--   FROM families ORDER BY name;

-- ══════════════════════════════════════════════════════════════════
-- A family's own ways to earn
--
-- The four built-in earners are the same for everyone. Everything else
-- a family counts -- the Clarks' Sunday call, somebody else's game
-- night -- goes in here, as a list of {id, emoji, label, detail,
-- points} written by the Points & How to Earn page.
--
-- Nothing in the database awards these: claiming one goes through the
-- ordinary submit path with the rule's name and amount filled in, so
-- the row lands in point_submissions like any other and the activity
-- feed reads the same. This column is the menu, not the ledger.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE families ADD COLUMN IF NOT EXISTS earn_rules JSONB;
