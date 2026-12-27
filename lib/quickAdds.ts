// A family's Quick Add cards: what they decided is worth points.
//
// Lives here because two screens need the same answer -- The Cup, where
// the cards are edited and tapped, and Home, where "Earn this week"
// lists them. Home used to print "Sunday Call +50" and "Photo Contest
// +100" as fixed text, which was true of this family and nobody else.

export type QuickAdd = {
  emoji: string;
  label: string;
  points: number;
  category: string;
};

// This list is now the whole menu of what a family counts, not four
// shortcuts beside it, so there is room for more than four.
export const MAX_QUICK_ADDS = 12;

// A new family starts with none: what counts for points is theirs to
// decide, so they build the cards rather than inherit ours.
export const DEFAULT_QUICK_ADDS: QuickAdd[] = [];

// What the first four slots used to mean, back when they were fixed.
// Families who set theirs up then have {label, points} saved with the
// emoji and category implied by position, so fill those back in.
export const LEGACY_SLOTS = [
  { emoji: '📞', category: 'sunday_call' },
  { emoji: '🎲', category: 'board_game' },
  { emoji: '🍳', category: 'recipe' },
  { emoji: '🤝', category: 'miscellaneous' },
];

export const blankQuickAdd = (): QuickAdd => ({
  emoji: '⭐️', label: '', points: 10, category: 'miscellaneous',
});

// Turn whatever is in families.quick_adds into cards we can render.
// Returns null when the family has nothing saved, which the caller can
// tell apart from "saved an empty list".
export function normalizeQuickAdds(saved: unknown): QuickAdd[] | null {
  if (!Array.isArray(saved) || saved.length === 0) return null;

  // Saved before the photo contest moved to its own page: drop that slot.
  const wasPhotoShape =
    saved.length === 4 && /photo/i.test((saved[1] as any)?.label ?? '');
  const base = wasPhotoShape ? [saved[0], saved[2], saved[3]] : saved;

  // Cards saved before emoji and category were editable carry neither,
  // so fall back to what that position used to mean. Nothing is
  // dropped: a family who set up four keeps four.
  return base.slice(0, MAX_QUICK_ADDS).map((q: any, i: number) => ({
    emoji:    q?.emoji || LEGACY_SLOTS[i]?.emoji || '⭐️',
    label:    q?.label ?? '',
    points:   Number(q?.points) || 10,
    category: q?.category || LEGACY_SLOTS[i]?.category || 'miscellaneous',
  }));
}
