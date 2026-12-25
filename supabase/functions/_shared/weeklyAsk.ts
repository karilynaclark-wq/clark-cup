// The one question the Knowledge tab asks each week.
//
// Shared by the app and the send-push function, so Wednesday's reminder
// asks exactly what the person finds when they open the tab. It lives
// here because a function can only be deployed with files under
// supabase/functions; keep it free of imports so both sides can load it.
//
// Most weeks it comes from a rotation: some questions are about one
// person in the family, some are about the family as a whole. In the
// week of a holiday everyone is asked about that holiday instead.
//
// Worked out from the date and who is looking, so it costs nothing and
// needs no table.

export type WeeklyAsk = {
  question: string;
  // Whose page the answer is filed under. Null when the question is not
  // about one person, in which case it is kept as a family memory.
  who: string | null;
};

// Who a question may be about, in the order they come round.
//
// Taken from families.household when a family has set one, which exists
// because a family's own list is not always the same as its accounts:
// the Clarks ask about Dad, who has no login. Otherwise it falls back to
// whoever is in the family.
export function householdOf(
  saved: unknown,
  memberNames: string[],
): string[] {
  const named = Array.isArray(saved)
    ? saved.map((n) => String(n).trim()).filter(Boolean)
    : [];
  return named.length > 0 ? named : memberNames.filter(Boolean);
}

type Question =
  | { about: 'person'; text: (name: string) => string }
  | { about: 'family'; text: string };

// Every question should bring back an actual memory, not an opinion.
// Worded to work whether the person is still here or not -- Dad is in
// this list.
//
// Keep the length a number that shares no factor with the number of
// people being asked about (5 or 6): that is what makes every person
// come up with every question before any pairing repeats. 11 does.
const QUESTIONS: Question[] = [
  { about: 'person', text: (n) => `What’s your favorite or funniest memory of ${n}?` },
  { about: 'family', text: 'Which family trip was your favorite?' },
  { about: 'person', text: (n) => `What’s a time ${n} really came through for you?` },
  { about: 'person', text: (n) => `What is a story about ${n} everyone should know?` },
  { about: 'person', text: (n) => `What is something ${n} taught you?` },
  { about: 'family', text: 'What’s a family tradition or joke that makes no sense to outsiders?' },
  { about: 'person', text: (n) => `Where did you and ${n} go that you still talk about?` },
  { about: 'person', text: (n) => `What is a time ${n} made you laugh until you cried?` },
  { about: 'family', text: 'What do you remember most about the house you grew up in?' },
  { about: 'person', text: (n) => `What is the funniest thing ${n} has ever done?` },
  { about: 'person', text: (n) => `What were you and ${n} doing ten years ago?` },
];

// Easter Sunday in the Western calendar (the "anonymous Gregorian"
// method), since it moves every year.
export function easterOf(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

const HOLIDAYS: { on: (year: number) => Date; question: string }[] = [
  { on: easterOf,                     question: 'What’s your favorite Easter memory?' },
  { on: (y) => new Date(y, 11, 25),   question: 'What’s your favorite Christmas memory?' },
  { on: (y) => new Date(y, 11, 31),   question: 'What’s your favorite New Year’s Eve memory?' },
];

// Weeks run Monday to Sunday, like everything else in the app.
function mondayOf(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

function holidayQuestion(today: Date): string | null {
  const monday = mondayOf(today);
  const next = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
  const day = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  // The Monday's year, so New Year's Eve still counts on the days of
  // its week that fall in January.
  const thisWeek = HOLIDAYS
    .map((h) => ({ on: h.on(monday.getFullYear()), question: h.question }))
    .filter((h) => h.on >= monday && h.on < next);

  // When Christmas is a Monday, New Year's Eve is the Sunday of the same
  // week: ask about whichever is still to come.
  return (thisWeek.find((h) => h.on >= day) ?? thisWeek[thisWeek.length - 1])?.question ?? null;
}

export function weeklyAsk(people: string[], today: Date, viewer: string): WeeklyAsk {
  const holiday = holidayQuestion(today);
  if (holiday) return { who: null, question: holiday };

  // Nobody is asked about themselves.
  const others = people.filter((n) => n.toLowerCase() !== viewer.toLowerCase());
  const pool = others.length > 0 ? others : people;

  // Counting weeks rather than hashing them. Hashing gave the same
  // person three times in six weeks and left others out entirely; a
  // count walks the list in order, so everyone comes round in turn.
  const m = mondayOf(today);
  const week = Math.floor(Date.UTC(m.getFullYear(), m.getMonth(), m.getDate(), 12) / (7 * 86_400_000));

  // Each person starts at a different point in the cycle, so two people
  // are rarely asked the same thing in the same week.
  let offset = 0;
  for (const ch of viewer) offset = (offset * 31 + ch.charCodeAt(0)) >>> 0;
  const n = week + offset;

  // With no one on record yet there is only the family to ask about.
  const usable = pool.length > 0 ? QUESTIONS : QUESTIONS.filter((q) => q.about === 'family');
  const q = usable[n % usable.length];
  if (q.about === 'family') return { who: null, question: q.text };
  const who = pool[n % pool.length];
  return { who, question: q.text(who) };
}
