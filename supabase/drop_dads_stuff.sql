-- ══════════════════════════════════════════════════════════════════
-- Remove Dad's Stuff.
--
-- It was a one-off: the family photographed what was in the house and
-- said what they'd like to keep. That's done, and it is the one part of
-- the app that could never mean anything to another family, so it goes
-- rather than being carried along switched off.
--
-- Takes with it 78 items, 239 claims and 3 comments. The 85 photos
-- (270 MB) under photos/dads-stuff/ were deleted through the Storage
-- API first, since storage.protect_delete() refuses a plain DELETE.
--
-- supabase/dads_stuff.sql stays in the repo as the record of what this
-- was. Nothing else in the schema referenced these tables -- no view,
-- function or trigger -- so this drops cleanly.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

DROP TABLE IF EXISTS dads_stuff_comments CASCADE;
DROP TABLE IF EXISTS dads_stuff_votes    CASCADE;
DROP TABLE IF EXISTS dads_stuff_items    CASCADE;

-- The per-family switch that showed the section on the home page.
ALTER TABLE families DROP COLUMN IF EXISTS dads_stuff;
