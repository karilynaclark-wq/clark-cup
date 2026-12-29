-- ══════════════════════════════════════════════════════════════════
-- Family Cup: Side Quests
--
-- Once a month a family is handed one odd thing to go and do. The first
-- person to claim it takes the points and the quest closes; everybody
-- else gets nothing. A quest stays open until it is claimed or until the
-- next month's draw replaces it.
--
-- The copy is snapshotted onto the row rather than looked up from the
-- app's quest bank, so editing the bank later never rewrites what a
-- family was actually asked to do.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

CREATE TABLE IF NOT EXISTS side_quests (
  id         UUID DEFAULT gen_random_uuid() PRIMARY KEY,
  family_id  UUID NOT NULL REFERENCES families(id) ON DELETE CASCADE,
  quest_key  TEXT NOT NULL,
  -- The drawn word for quests that carry a list ('Georgian', 'a corgi').
  detail     TEXT,
  -- The sentence the family saw, draw already filled in.
  title      TEXT NOT NULL,
  blurb      TEXT NOT NULL,
  emoji      TEXT NOT NULL DEFAULT '✨',
  points     INTEGER NOT NULL DEFAULT 60 CHECK (points > 0),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Set the moment somebody claims it. Both go together.
  winner_id  UUID REFERENCES profiles(id) ON DELETE SET NULL,
  claimed_at TIMESTAMPTZ,
  -- What they did, in their words, plus a photo if they had one.
  proof      TEXT,
  photo_url  TEXT,
  CONSTRAINT claim_is_whole CHECK ((winner_id IS NULL) = (claimed_at IS NULL))
);

-- One open quest per family at a time: the monthly draw checks this
-- before it hands out another, and Home reads exactly one row.
CREATE UNIQUE INDEX IF NOT EXISTS side_quests_one_open
  ON side_quests (family_id) WHERE winner_id IS NULL;

CREATE INDEX IF NOT EXISTS side_quests_recent
  ON side_quests (family_id, started_at DESC);

ALTER TABLE side_quests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "See your family's quests"  ON side_quests;
DROP POLICY IF EXISTS "Claim an open quest"       ON side_quests;

CREATE POLICY "See your family's quests"
  ON side_quests FOR SELECT USING (family_id = current_family_id());

-- Anyone in the family may claim, but only an unclaimed quest, and only
-- for themselves. The WHERE clause of the UPDATE is what makes it first
-- past the post: two people tapping at once, one row, one winner.
CREATE POLICY "Claim an open quest"
  ON side_quests FOR UPDATE
  USING (family_id = current_family_id() AND winner_id IS NULL)
  WITH CHECK (
    family_id = current_family_id()
    AND winner_id = (SELECT id FROM profiles WHERE auth_user_id = auth.uid())
  );

-- ── The points ────────────────────────────────────────────────────
-- Awarded by the database, not the client, so a claim cannot be made
-- without paying out and cannot be paid twice. source_id ties the
-- submission to the quest, which also gives us the no-double-award
-- conflict target the other triggers use.
CREATE OR REPLACE FUNCTION side_quest_points() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.winner_id IS NOT NULL AND OLD.winner_id IS NULL THEN
    INSERT INTO point_submissions
      (user_id, family_id, category, custom_name, points, photo_url, notes, source_id)
    VALUES (
      NEW.winner_id, NEW.family_id, 'miscellaneous',
      'Side Quest: ' || NEW.title,
      NEW.points, NEW.photo_url, NEW.proof, NEW.id)
    ON CONFLICT (source_id) WHERE source_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS side_quest_points_trg ON side_quests;
CREATE TRIGGER side_quest_points_trg
  AFTER UPDATE ON side_quests
  FOR EACH ROW EXECUTE FUNCTION side_quest_points();

-- Deleting a quest takes its points with it, the way memories do.
CREATE OR REPLACE FUNCTION side_quest_unpoints() RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM point_submissions WHERE source_id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS side_quest_unpoints_trg ON side_quests;
CREATE TRIGGER side_quest_unpoints_trg
  BEFORE DELETE ON side_quests
  FOR EACH ROW EXECUTE FUNCTION side_quest_unpoints();

-- ── Making way for next month ─────────────────────────────────────
-- A quest nobody managed stays open all month and then steps aside, so
-- the draw always has somewhere to put the new one. Expired quests keep
-- their row: they are the family's record of what went unclaimed.
ALTER TABLE side_quests ADD COLUMN IF NOT EXISTS expired_at TIMESTAMPTZ;

DROP INDEX IF EXISTS side_quests_one_open;
CREATE UNIQUE INDEX IF NOT EXISTS side_quests_one_open
  ON side_quests (family_id) WHERE winner_id IS NULL AND expired_at IS NULL;

-- ── The monthly draw ──────────────────────────────────────────────
-- 15:00 UTC on the 1st, which is nine in the morning in Chicago.
-- Replace <CRON_SECRET> before running this by hand.
SELECT cron.unschedule('familycup-side-quest')
 WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'familycup-side-quest');

SELECT cron.schedule('familycup-side-quest', '0 15 1 * *', $cron$
  SELECT net.http_post(
    url     := 'https://tdprtdazqneazisdpqls.functions.supabase.co/send-push',
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret','<CRON_SECRET>'),
    body    := jsonb_build_object('job', 'side_quest'));
$cron$);
