-- ══════════════════════════════════════════════════════════════════
-- Family Cup: hide the standings for a while
--
-- Hiding the bar chart on its own achieves nothing. Three other things
-- give the game away:
--   * the "you are in 3rd place" card on opening the app
--   * the per-person pages, reached by tapping a bar
--   * the rank-change push, which literally announces who took the lead
--
-- So one date governs all of them. While today is on or before
-- hide_rankings_until, nobody is told where they stand. It expires on
-- its own, so nothing has to be remembered on 1 January.
--
-- Points keep accruing the whole time and the activity feed carries on
-- as normal -- you can see what everyone scored, just not the table.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE families
  ADD COLUMN IF NOT EXISTS hide_rankings_until DATE;

COMMENT ON COLUMN families.hide_rankings_until IS
  'While CURRENT_DATE <= this, standings are hidden: chart, launch card, person pages, rank pushes. NULL means show.';

UPDATE families
   SET hide_rankings_until = DATE '2026-12-31'
 WHERE name = 'The Clarks';

-- Check:
-- SELECT name, hide_rankings_until FROM families;
