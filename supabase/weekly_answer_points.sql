-- ══════════════════════════════════════════════════════════════════
-- Answering the week's question is worth 100, not 10
--
-- Adding anything to the record pays 10. Answering the one question the
-- Knowledge tab asks each week pays 100, because that is the thing the
-- family has to be talked into doing and the thing worth having.
--
-- memories.from_ask marks the ones that came in that way. It is set by
-- the memories function when the app hands it the question it asked, so
-- somebody typing the same sentence into the box unprompted still gets
-- 10.
--
-- That flag arrives from the client, though, so the 100 is also capped
-- at one a week per person here. Answering twice in a week is worth 100
-- and then 10 -- there is only one question a week to answer -- and
-- anyone calling the function directly gains a single week's answer at
-- most, not an open tap. The cap lives in the points trigger rather than
-- in a unique index so that a second answer is still kept as a memory
-- instead of failing to save.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE memories ADD COLUMN IF NOT EXISTS from_ask BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION memory_points() RETURNS TRIGGER AS $$
DECLARE
  first_answer BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM point_submissions WHERE source_id = OLD.id;
    RETURN OLD;
  END IF;
  IF NEW.created_by IS NOT NULL
     AND NEW.source = 'app' AND NEW.event_id IS NULL THEN

    -- One question a week, so one hundred a week.
    first_answer := NEW.from_ask AND NOT EXISTS (
      SELECT 1 FROM point_submissions
       WHERE user_id = NEW.created_by
         AND category = 'weekly_answer'
         AND submitted_at >= date_trunc('week', now())
    );

    INSERT INTO point_submissions (user_id, family_id, category, custom_name, points, source_id)
    VALUES (
      NEW.created_by, NEW.family_id,
      CASE
        WHEN first_answer            THEN 'weekly_answer'
        WHEN NEW.kind = 'knowledge'  THEN 'knowledge_added'
        ELSE 'memory_added'
      END,
      CASE
        WHEN first_answer            THEN 'Answered the week''s question'
        WHEN NEW.kind = 'knowledge'  THEN 'Added to the family record'
        ELSE 'Added a memory'
      END,
      CASE WHEN first_answer THEN 100 ELSE 10 END,
      NEW.id)
    ON CONFLICT (source_id) WHERE source_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

ALTER TABLE point_submissions DROP CONSTRAINT IF EXISTS point_submissions_category_check;
ALTER TABLE point_submissions ADD CONSTRAINT point_submissions_category_check
  CHECK (category IN ('sunday_call', 'weekly_photo', 'board_game', 'recipe',
                      'miscellaneous', 'event_added', 'event_photo',
                      'memory_added', 'knowledge_added', 'weekly_answer'));

-- ── Check ─────────────────────────────────────────────────────────
-- SELECT category, count(*), sum(points) FROM point_submissions GROUP BY 1 ORDER BY 1;
