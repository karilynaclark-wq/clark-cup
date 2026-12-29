-- A family can cap how many record entries pay out in a day, so a long
-- evening of typing up old stories doesn't outscore a year of showing up.
--
--   families.point_values ->> 'record_per_day'
--     absent or not a number  -> no cap, as before
--     '1'                     -> the first entry each day pays, the rest are free
--
-- The day is the family's own call_tz, falling back to UTC, so the cutoff
-- lands at their midnight and not at 6pm.

CREATE OR REPLACE FUNCTION memory_points() RETURNS TRIGGER AS $$
DECLARE
  rate  INT;
  cap   INT;
  zone  TEXT;
  today INT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM point_submissions WHERE source_id = OLD.id;
    RETURN OLD;
  END IF;
  IF NEW.created_by IS NOT NULL
     AND NEW.source = 'app' AND NEW.event_id IS NULL THEN

    -- How many of these the family lets one person bank in a day.
    SELECT NULLIF(btrim(f.point_values ->> 'record_per_day'), ''), COALESCE(f.call_tz, 'UTC')
      INTO cap, zone
      FROM families f WHERE f.id = NEW.family_id;

    IF cap IS NOT NULL AND cap >= 0 THEN
      SELECT count(*) INTO today
        FROM point_submissions ps
       WHERE ps.user_id = NEW.created_by
         AND ps.family_id = NEW.family_id
         AND ps.category IN ('weekly_answer', 'knowledge_added', 'memory_added')
         AND (ps.submitted_at AT TIME ZONE zone)::date
             = (now() AT TIME ZONE zone)::date;
      -- Already at the cap: the entry is still kept, it just doesn't pay.
      IF today >= cap THEN RETURN NEW; END IF;
    END IF;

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

UPDATE families
   SET point_values = COALESCE(point_values, '{}'::jsonb) || '{"record_per_day":"1"}'::jsonb
 WHERE name = 'The Clarks';
