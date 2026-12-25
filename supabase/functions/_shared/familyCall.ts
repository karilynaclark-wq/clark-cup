// The family's weekly call, if they hold one.
//
// Shared by the app and the send-push function, so the card on the home
// page and the reminder half an hour beforehand agree on the same
// instant. It lives here because a function can only be deployed with
// files under supabase/functions; keep it free of imports so both sides
// can load it.
//
// The Clarks call at 10am Chicago every Sunday, which the code used to
// hardcode. Every other family is assumed not to hold a call at all --
// families.call_day / call_time / call_tz are NULL and nothing shows.

export type FamilyCall = {
  day: number;    // 0 = Sunday, as JS counts weekdays
  time: string;   // 'HH:MM' or 'HH:MM:SS', wall clock in the family's zone
  tz: string;     // IANA zone, e.g. 'America/Chicago'
};

// A family row straight out of the database, where any of the three may
// be null. Returns null unless all three are set.
export function callOf(row: {
  call_day?: number | null;
  call_time?: string | null;
  call_tz?: string | null;
} | null | undefined): FamilyCall | null {
  if (row?.call_day == null || !row.call_time || !row.call_tz) return null;
  return { day: row.call_day, time: row.call_time, tz: row.call_tz };
}

// How far `at` is from UTC in the given zone, in milliseconds. Positive
// east of Greenwich.
function offsetMs(at: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUTC = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour') % 24, g('minute'), g('second'));
  return asUTC - at.getTime();
}

// The instant at which a wall-clock time in a zone actually happens.
// Guess, then correct by the offset in force at the guess -- which is
// what makes it right on either side of daylight saving.
function instantOf(y: number, m: number, d: number, hh: number, mm: number, tz: string): Date {
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  return new Date(guess - offsetMs(new Date(guess), tz));
}

// The next time the call comes round, as an absolute instant. Today's
// counts until it starts; after that it rolls to next week.
export function nextCall(call: FamilyCall, now: Date = new Date()): Date {
  const [hh, mm] = call.time.split(':').map(Number);

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: call.tz,
    year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short',
  }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const today = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(g('weekday'));

  const ahead = (call.day - today + 7) % 7;
  const y = Number(g('year')), m = Number(g('month')), d = Number(g('day'));

  let when = instantOf(y, m, d + ahead, hh, mm, call.tz);
  if (when.getTime() <= now.getTime()) {
    when = instantOf(y, m, d + ahead + 7, hh, mm, call.tz);
  }
  return when;
}

// 'today' / 'tomorrow' / 'in 3 days', counted in the family's own zone
// so it doesn't say tomorrow to someone for whom it is already today.
export function daysToCall(call: FamilyCall, now: Date = new Date()): string {
  const dayIn = (at: Date, tz: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' })
      .format(at);

  const next = nextCall(call, now);
  const a = dayIn(now, call.tz), b = dayIn(next, call.tz);
  const days = Math.round(
    (Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000,
  );
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`;
}

export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
