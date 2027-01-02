-- ══════════════════════════════════════════════════════════════════
-- Family Cup: thumbnails
--
-- A list only ever needed a small picture, but it was given the
-- original every time: the Photos tab pulled its whole history at full
-- resolution on every open. Each photo now has a 400px copy stored
-- beside it, and lists read that instead.
--
-- NULL means a photo uploaded before this existed, or one whose
-- thumbnail failed. The app falls back to the full picture, so an
-- entry without one still works -- it is just heavier.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE photo_entries ADD COLUMN IF NOT EXISTS thumb_url TEXT;
ALTER TABLE memory_photos ADD COLUMN IF NOT EXISTS thumb_url TEXT;
