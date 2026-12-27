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
  // The full name, used where there is room: the edit sheet.
  label: string;
  // What fits on a card without being cut off.
  short: string;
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
    short: 'Family record',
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
    short: 'Photo contest',
    detail: 'One photo each per week. The family votes, and the winner takes it.',
    fallback: 100,
    unit: 'win',
  },
  {
    key: 'event',
    emoji: '🗓',
    label: 'Adding something to the calendar',
    short: 'Calendar event',
    detail: 'A birthday, a trip, a wedding — anything the family should know is coming.',
    fallback: 10,
    unit: 'each',
  },
  {
    key: 'photo',
    emoji: '🖼',
    label: 'Putting a photo on a memory',
    short: 'Photo on a memory',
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

