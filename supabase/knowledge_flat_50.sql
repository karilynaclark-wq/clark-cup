-- ══════════════════════════════════════════════════════════════════
-- One rate for the family record: 50
--
-- It had grown three: 10 for knowledge, 10 for a memory, 100 for
-- answering the week's question. Adding to the record is the same act
-- whichever door you come in by, so it is worth the same -- 50.
--
-- That also retires the once-a-week cap on the weekly answer, which
-- only existed because that one was worth ten times the others and the
-- flag behind it comes from the client. With every door paying the
-- same there is nothing to game.
--
-- from_ask and the weekly_answer category stay: the points are equal
-- but the activity feed still reads better saying which it was.
--
-- Existing rows are left alone. Re-rating 400-odd entries after the
-- fact would move the standings, and the points people already earned
-- were earned under the rule as it stood.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION memory_points() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM point_submissions WHERE source_id = OLD.id;
    RETURN OLD;
  END IF;
  IF NEW.created_by IS NOT NULL
     AND NEW.source = 'app' AND NEW.event_id IS NULL THEN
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
      50, NEW.id)
    ON CONFLICT (source_id) WHERE source_id IS NOT NULL DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── Check ─────────────────────────────────────────────────────────
-- SELECT category, count(*), min(points), max(points)
--   FROM point_submissions
--  WHERE category IN ('memory_added', 'knowledge_added', 'weekly_answer')
--  GROUP BY 1 ORDER BY 1;
