// Reading a date out of what somebody typed.
//
// The record is worded as often as it is dated -- "August 1983",
// "Autumn 1973", "the summer we moved" -- and that is worth keeping, so
// this never replaces a person's words. It only works out whether those
// words also pin down one particular day, which is the one thing the
// timeline can sort on exactly.
//
// A month without a day is recognised but deliberately not given one.
// Storing "March 1979" as the 1st of March would make the entry read
// "1 March" on the page, a day nobody claimed: the screens show
// happened_on in preference to the words whenever it is set. Left
// undated, the entry still sorts into March 1979, because the sort
// reads months and years out of the wording too.

const MONTHS = [
  'january', 'february', 'march', 'april', 'may', 'june',
  'july', 'august', 'september', 'october', 'november', 'december',
];

export type When = {
  /** An exact day, as YYYY-MM-DD, or null when the words don't give one. */
  on: string | null;
  /** How much the words actually pinned down. */
  precision: 'day' | 'month' | 'none';
};

const monthIndex = (name: string) => {
  const m = name.trim().toLowerCase().replace(/\.$/, '');
  // Whole name first, so "mar" cannot match before "march" does.
  const exact = MONTHS.indexOf(m);
  if (exact >= 0) return exact;
  if (m.length < 3) return -1;
  return MONTHS.findIndex((full) => full.startsWith(m));
};

const pad = (n: number) => String(n).padStart(2, '0');

// Rejects the 31st of February rather than letting Date roll it over
// into March, which would file the entry under a month nobody typed.
function build(year: number, month: number, day: number): string | null {
  if (year < 1800 || year > 2999) return null;
  if (month < 1 || month > 12) return null;
  if (day < 1 || day > 31) return null;
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function parseWhen(input: string): When {
  const text = (input ?? '').trim();
  if (!text) return { on: null, precision: 'none' };

  // 1979-03-22
  const iso = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const on = build(+iso[1], +iso[2], +iso[3]);
    if (on) return { on, precision: 'day' };
  }

  // 3/22/1979 — month first, the way it is written here.
  const slash = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (slash) {
    const on = build(+slash[3], +slash[1], +slash[2]);
    if (on) return { on, precision: 'day' };
  }

  // March 22, 1979 · March 22 1979 · Mar. 22, 1979
  const monthFirst = text.match(/^([A-Za-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/);
  if (monthFirst) {
    const mi = monthIndex(monthFirst[1]);
    if (mi >= 0) {
      const on = build(+monthFirst[3], mi + 1, +monthFirst[2]);
      if (on) return { on, precision: 'day' };
    }
  }

  // 22 March 1979 · 22nd March 1979
  const dayFirst = text.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\.?,?\s+(\d{4})$/);
  if (dayFirst) {
    const mi = monthIndex(dayFirst[2]);
    if (mi >= 0) {
      const on = build(+dayFirst[3], mi + 1, +dayFirst[1]);
      if (on) return { on, precision: 'day' };
    }
  }

  // March 1979 — a real month, but no day to give it.
  const monthOnly = text.match(/^([A-Za-z]+)\.?\s+(\d{4})$/);
  if (monthOnly && monthIndex(monthOnly[1]) >= 0) {
    return { on: null, precision: 'month' };
  }

  return { on: null, precision: 'none' };
}

/** What to put in the When box when an entry is opened for editing. */
export function whenFieldValue(
  happenedText: string | null,
  happenedOn: string | null,
): string {
  // Their own words win: they are what the page shows when there is no
  // exact date, and they are what the person recognises.
  if (happenedText?.trim()) return happenedText.trim();
  if (!happenedOn) return '';
  const [y, mo, d] = happenedOn.split('-').map(Number);
  if (!y || !mo || !d) return happenedOn;
  return `${MONTHS[mo - 1].replace(/^./, (c) => c.toUpperCase())} ${d}, ${y}`;
}
