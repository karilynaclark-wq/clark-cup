// The evergreen ways to earn, and what each is worth.
//
// These are the ones that are always available -- not the family's own
// Quick Add cards, which they write themselves, and not a one-off
// request, which has no fixed value by definition.
//
// Each rate is resolved the same way in the database, by point_value()
// in supabase/point_values.sql: a family's own number from
// families.point_values if they have set one, otherwise the default
// here. The two must agree, so if you change a default change it in
// both places.
//
// The photo contest is the exception: it keeps its own
// families.contest_points column, because it is settled in the push
// function rather than a trigger.

export type EarnRule = {
  // The key in families.point_values. 'contest' is stored in its own
  // column instead; the page knows about that.
  key: 'record' | 'photo' | 'event' | 'contest';
  emoji: string;
  label: string;
  detail: string;
  // What it is worth when a family has not changed it. Must match the
  // fallback passed to point_value() in the trigger.
  fallback: number;
  // 'each' for something you can do repeatedly, 'win' for the contest.
  unit: 'each' | 'win';
};

export const EARN_RULES: EarnRule[] = [
  {
    key: 'record',
    emoji: '📅',
    label: 'Adding to the family record',
    detail:
      'A memory, something about someone, or an answer to the week’s question. ' +
      'Every door pays the same.',
    fallback: 50,
    unit: 'each',
  },
  {
    key: 'contest',
    emoji: '📸',
    label: 'Winning the photo contest',
    detail: 'One photo each per week. The family votes, and the winner takes it.',
    fallback: 100,
    unit: 'win',
  },
  {
    key: 'event',
    emoji: '🗓',
    label: 'Adding something to the calendar',
    detail: 'A birthday, a trip, a wedding — anything the family should know is coming.',
    fallback: 10,
    unit: 'each',
  },
  {
    key: 'photo',
    emoji: '🖼',
    label: 'Putting a photo on a memory',
    detail: 'Any picture added to something already in the record.',
    fallback: 5,
    unit: 'each',
  },
];

// What a family actually pays, given the row from families.
export function rateOf(
  rule: EarnRule,
  saved: Record<string, unknown> | null | undefined,
  contestPoints: number | null | undefined,
): number {
  if (rule.key === 'contest') return Number(contestPoints) || rule.fallback;
  const raw = saved?.[rule.key];
  if (raw === undefined || raw === null || String(raw).trim() === '') return rule.fallback;
  const n = Number(String(raw).trim());
  if (!Number.isFinite(n)) return rule.fallback;
  return Math.max(0, Math.min(1000, Math.round(n)));
}

// ── A family's own ways to earn ────────────────────────────────────
// The four above are the same for every family. Anything else a family
// counts -- the Clarks' Sunday call, somebody else's game night -- is
// one of these, written on the Points & How to Earn page and stored in
// families.earn_rules.
//
// Claiming one does not go through a trigger: it opens the ordinary
// submit sheet with the name and amount filled in, so the row lands in
// point_submissions like any other. This list is the menu, not the
// ledger.

export type CustomRule = {
  id: string;
  emoji: string;
  label: string;
  detail: string;
  points: number;
};

// Enough to cover what a family actually does without the page turning
// into a scroll of near-duplicates.
export const MAX_CUSTOM_RULES = 12;

export const blankCustomRule = (): CustomRule => ({
  id: `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  emoji: '⭐',
  label: '',
  detail: '',
  points: 50,
});

// Reads whatever is in the column, which may have been written by an
// older build or half-edited. A rule with no name is dropped; anything
// else is coerced rather than discarded.
export function normalizeCustomRules(saved: unknown): CustomRule[] {
  if (!Array.isArray(saved)) return [];
  const out: CustomRule[] = [];
  for (const row of saved) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const label = String(r.label ?? '').trim();
    if (!label) continue;
    const n = Number(r.points);
    out.push({
      id: String(r.id ?? '').trim() || blankCustomRule().id,
      emoji: String(r.emoji ?? '').trim() || '⭐',
      label: label.slice(0, 40),
      detail: String(r.detail ?? '').trim().slice(0, 120),
      points: Number.isFinite(n) ? Math.max(0, Math.min(1000, Math.round(n))) : 50,
    });
    if (out.length >= MAX_CUSTOM_RULES) break;
  }
  return out;
}
