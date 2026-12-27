// Questions somebody can pick for themselves, when the one the app asked
// this week isn't one they have an answer to.
//
// ── Filling this in ───────────────────────────────────────────────
// This is the file to edit. Add questions to a theme's `questions`
// array, or add a whole theme to THEMES. Nothing else needs to change:
// the browse page renders whatever is here.
//
//   about: 'family'  — asked as written. Answered in the Knowledge tab's
//                      box, and kept as a family memory.
//   about: 'person'  — `text` is given a name. The browse page asks who
//                      before opening that person's page.
//
// Every answer is worth 50, the same as anything else added to the
// record. Keep them answerable with a story and a rough date -- an
// undated memory never resurfaces, which is the whole point of asking.
//
// The weekly rotation has its own shorter list in
// supabase/functions/_shared/weeklyAsk.ts, because the push function
// needs it too. This one is the browsable set and can be as long as you
// like.

export type BankQuestion =
  | { id: string; about: 'family'; text: string }
  | { id: string; about: 'person'; text: (name: string) => string };

export type QuestionTheme = {
  key: string;
  title: string;
  // One line under the heading. Say what kind of answer belongs here.
  blurb: string;
  // Months (1-12) this theme belongs to, for anything tied to a time of
  // year. In season it sorts to the top of the page; out of season it
  // stays listed, because somebody remembering a December in July
  // should still be able to write it down.
  months?: number[];
  questions: BankQuestion[];
};

export const THEMES: QuestionTheme[] = [
  {
    key: 'holidays',
    title: 'The holidays',
    blurb: 'Whatever your family keeps at the end of the year. Older ones count too -- say which year.',
    months: [11, 12, 1],
    questions: [
      { id: 'x-memory',    about: 'family', text: 'What’s your favourite holiday memory?' },
      { id: 'x-tradition', about: 'family', text: 'What’s your favourite holiday tradition?' },
      { id: 'x-best',      about: 'family', text: 'Who gives the best presents, and what gave them away?' },
      { id: 'x-morning',   about: 'family', text: 'What were the holidays like growing up?' },
      { id: 'x-table',     about: 'family', text: 'What is always on the table, and who makes it?' },
      { id: 'x-gift',      about: 'family', text: 'What’s the best present you have ever been given?' },
      { id: 'x-gave',      about: 'family', text: 'What’s the best present you have ever given someone?' },
      { id: 'x-wrong',     about: 'family', text: 'Which year went wrong, and how?' },
      { id: 'x-ornament',  about: 'family', text: 'Which decoration has a story behind it?' },
      { id: 'x-together',  about: 'family', text: 'Which year was everyone together, and what do you remember about it?' },
      { id: 'x-whose',     about: 'person', text: (n) => `What is ${n} like at this time of year?` },
      { id: 'x-person',    about: 'person', text: (n) => `What is a holiday you remember with ${n}?` },
    ],
  },
  {
    key: 'people',
    title: 'About someone',
    blurb: 'Pick a question, then pick who it is about.',
    questions: [
      { id: 'p-funny',   about: 'person', text: (n) => `What’s the funniest thing ${n} has ever done?` },
      { id: 'p-through', about: 'person', text: (n) => `What’s a time ${n} really came through for you?` },
      { id: 'p-taught',  about: 'person', text: (n) => `What is something ${n} taught you?` },
      { id: 'p-story',   about: 'person', text: (n) => `What is a story about ${n} everyone should know?` },
    ],
  },
  {
    key: 'together',
    title: 'All of us',
    blurb: 'The ones with the whole family in them.',
    questions: [
      { id: 'f-trip',      about: 'family', text: 'Which family trip was your favourite?' },
      { id: 'f-tradition', about: 'family', text: 'What’s a family tradition or joke that makes no sense to outsiders?' },
      { id: 'f-house',     about: 'family', text: 'What do you remember most about the house you grew up in?' },
    ],
  },
  {
    key: 'beginnings',
    title: 'Where it started',
    blurb: 'The years before most of us were there.',
    questions: [
      // Fill in.
    ],
  },
  {
    key: 'everyday',
    title: 'Ordinary days',
    blurb: 'The small things nobody thinks to write down.',
    questions: [
      // Fill in.
    ],
  },
];

// What a question reads as. A person question needs a name; without one
// it is shown with a placeholder, which is what the browse page lists
// before anybody has been picked.
export function questionText(q: BankQuestion, name = 'them'): string {
  return q.about === 'person' ? q.text(name) : q.text;
}

// Themes with nothing in them yet are skipped rather than shown empty.
// A seasonal theme comes first while its season is on, so in December
// the holiday questions are the ones you land on.
export function filledThemes(now = new Date()): QuestionTheme[] {
  const month = now.getMonth() + 1;
  const inSeason = (t: QuestionTheme) => !!t.months?.includes(month);
  return THEMES
    .filter((t) => t.questions.length > 0)
    .sort((a, b) => Number(inSeason(b)) - Number(inSeason(a)));
}

export const totalQuestions = () =>
  THEMES.reduce((n, t) => n + t.questions.length, 0);
