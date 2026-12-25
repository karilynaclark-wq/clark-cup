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
  questions: BankQuestion[];
};

export const THEMES: QuestionTheme[] = [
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
export const filledThemes = () => THEMES.filter((t) => t.questions.length > 0);

export const totalQuestions = () =>
  THEMES.reduce((n, t) => n + t.questions.length, 0);
