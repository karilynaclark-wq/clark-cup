-- ══════════════════════════════════════════════════════════════════
-- Family Cup: seasons
--
-- Until now a family's totals were every point they had ever scored, so
-- the end of a year was only ever an announcement: the winner was
-- recorded in families.champions and everybody carried their score into
-- January. A family that wanted to start again had no way to.
--
--   families.season_start
--     NULL   -> all time, exactly as before. Every family starts here.
--     a date -> only points submitted on or after it count towards the
--               standings. Everything earlier stays in the table and
--               stays in the Activity Center; it just stops counting.
--
-- Nothing is deleted, so a past season can always be totted up again,
-- and moving the date backwards restores those points.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE families ADD COLUMN IF NOT EXISTS season_start DATE;

-- Whether one submission counts towards a family's current season.
--
-- The cutoff is a date and submitted_at is an instant, so the comparison
-- has to be made in the family's own zone: at UTC a season starting on
-- the 27th would begin at six in the evening on the 26th in Chicago, and
-- swallow that last evening of the old year.
CREATE OR REPLACE FUNCTION in_season(fam UUID, at TIMESTAMPTZ)
RETURNS BOOLEAN AS $$
  SELECT f.season_start IS NULL
      OR (at AT TIME ZONE COALESCE(f.call_tz, 'UTC'))::date >= f.season_start
    FROM families f WHERE f.id = fam;
$$ LANGUAGE sql STABLE;

-- ── Totals ────────────────────────────────────────────────────────
-- Every screen and the standings notifier read profiles.total_points,
-- so the season only has to be applied here. The cutoff comes from the
-- person's own family, not from the submission's, so moving somebody
-- between families does not drag another family's season with them.
CREATE OR REPLACE FUNCTION update_total_points() RETURNS TRIGGER AS $$
DECLARE touched UUID[];
BEGIN
  -- Whoever this row belonged to, and whoever it belongs to now.
  touched := ARRAY(
    SELECT DISTINCT x FROM unnest(ARRAY[
      CASE WHEN TG_OP <> 'INSERT' THEN OLD.user_id END,
      CASE WHEN TG_OP <> 'DELETE' THEN NEW.user_id END
    ]) AS x WHERE x IS NOT NULL
  );

  UPDATE profiles p
  SET total_points = (
        SELECT COALESCE(SUM(ps.points), 0)
        FROM point_submissions ps
        WHERE ps.user_id = p.id
          -- No season set: all time, the way it has always worked.
          AND in_season(p.family_id, ps.submitted_at)
      ),
      updated_at = NOW()
  WHERE p.id = ANY(touched);

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

-- ── Starting a season ─────────────────────────────────────────────
-- Re-adds up everyone in a family against the current cutoff. Called by
-- hand when a season is declared, and by the trigger below.
CREATE OR REPLACE FUNCTION recount_family_points(fam UUID)
RETURNS VOID AS $$
  UPDATE profiles p
     SET total_points = (
           SELECT COALESCE(SUM(ps.points), 0)
           FROM point_submissions ps
           WHERE ps.user_id = p.id
             AND in_season(p.family_id, ps.submitted_at)
         ),
         updated_at = NOW()
   WHERE p.family_id = fam;
$$ LANGUAGE sql;

-- Changing the cutoff re-adds the family up on the spot, and drops their
-- standings snapshot. An empty snapshot makes the notifier record where
-- everyone stands and say nothing, so a reset does not arrive as a burst
-- of "so-and-so climbed past you" for moves nobody made.
CREATE OR REPLACE FUNCTION season_changed() RETURNS TRIGGER AS $$
BEGIN
  IF NEW.season_start IS DISTINCT FROM OLD.season_start THEN
    PERFORM recount_family_points(NEW.id);
    DELETE FROM rank_snapshots WHERE family_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS season_changed_trg ON families;
CREATE TRIGGER season_changed_trg
  AFTER UPDATE ON families
  FOR EACH ROW EXECUTE FUNCTION season_changed();
