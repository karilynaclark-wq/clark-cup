-- ══════════════════════════════════════════════════════════════════
-- Family Cup: correcting the family record
--
-- A memory could be added and removed but never changed, so fixing a
-- date meant deleting the entry and writing it again, which lost who
-- added it and when. Mom found her 1979 datebook and had no way to put
-- the right date on the entry about the night she met Dad.
--
-- Editing is family-wide, not author-only, which is where this parts
-- company with deleting. Everything imported from the old spreadsheet is
-- attributed to whoever ran the import, so an author-only rule would
-- leave most of the record uncorrectable by the people who actually
-- remember it. Removing is still yours alone: a wrong edit can be
-- edited back, a deletion cannot.
--
-- Who last changed an entry is kept on the row, so a correction is
-- attributable even though anyone may make one.
--
-- Safe to re-run.
-- ══════════════════════════════════════════════════════════════════

ALTER TABLE memories ADD COLUMN IF NOT EXISTS edited_by UUID REFERENCES profiles(id) ON DELETE SET NULL;
ALTER TABLE memories ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;

DROP POLICY IF EXISTS "Correct a memory in your family" ON memories;
CREATE POLICY "Correct a memory in your family"
  ON memories FOR UPDATE
  USING (family_id = current_family_id())
  WITH CHECK (family_id = current_family_id());

-- The things an edit is allowed to touch are the wording and the date.
-- Who added it, which family it belongs to, whether it came from the
-- calendar or answered a question: none of that is the editor's to
-- change, and leaving it to the client would make it a client's
-- decision. Stamping the editor here rather than in the app means the
-- row cannot say it was corrected by somebody it was not.
CREATE OR REPLACE FUNCTION memory_edit_guard() RETURNS TRIGGER AS $$
BEGIN
  NEW.family_id  := OLD.family_id;
  NEW.created_by := OLD.created_by;
  NEW.created_at := OLD.created_at;
  NEW.source     := OLD.source;
  NEW.event_id   := OLD.event_id;
  NEW.from_ask   := OLD.from_ask;

  -- Only a real change of substance counts as an edit worth stamping,
  -- so re-saving the same words does not rewrite the credit.
  IF NEW.body           IS DISTINCT FROM OLD.body
     OR NEW.happened_on   IS DISTINCT FROM OLD.happened_on
     OR NEW.happened_text IS DISTINCT FROM OLD.happened_text
     OR NEW.people        IS DISTINCT FROM OLD.people THEN
    NEW.edited_at := NOW();
    NEW.edited_by := (SELECT id FROM profiles WHERE auth_user_id = auth.uid());
  ELSE
    NEW.edited_at := OLD.edited_at;
    NEW.edited_by := OLD.edited_by;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;

DROP TRIGGER IF EXISTS memory_edit_guard_trg ON memories;
CREATE TRIGGER memory_edit_guard_trg
  BEFORE UPDATE ON memories
  FOR EACH ROW EXECUTE FUNCTION memory_edit_guard();
