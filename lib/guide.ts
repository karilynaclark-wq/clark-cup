// What each part of the app is for, in one place.
//
// Two things read this: the hint card that appears on a tab the first
// time someone opens it, and the How it works page in Profile. They say
// the same words because they are the same words -- dismissing a hint
// should never lose anything.

export type GuideEntry = {
  // Also the AsyncStorage key, as `hint:<key>`.
  key: string;
  emoji: string;
  title: string;
  // One or two sentences. The hint card shows this; the How it works
  // page shows it under the same heading.
  body: string;
};

export const GUIDE: GuideEntry[] = [
  {
    key: 'home',
    emoji: '🏠',
    title: 'Home',
    body: "What's happening this week. Anything your family is still voting on shows up here, and the Activity Center below lists every point anyone has scored.",
  },
  {
    key: 'cup',
    emoji: '🏆',
    title: 'The Cup',
    body: "Where everyone stands, and everything you've earned. Tap Add to log something you did — your family votes on it, and it settles in 48 hours.",
  },
  {
    key: 'photos',
    emoji: '📸',
    title: 'Photos',
    body: 'One photo each per week. In by Monday night, vote on Tuesday, and the winner is announced Wednesday.',
  },
  {
    key: 'knowledge',
    emoji: '📅',
    title: 'Knowledge',
    body: "Your family's own record — stories, dates, who was there. Search it, look back at older photos, or answer the week's question. Anything you add is worth 50 points.",
  },
];

export const guideFor = (key: string) => GUIDE.find((g) => g.key === key);

// The longer explanations, shown only on the How it works page. These
// are the things nobody guesses from looking at a screen.
export const GUIDE_EXTRA: { emoji: string; title: string; body: string }[] = [
  {
    emoji: '🗳',
    title: 'How points get approved',
    body: "Nobody awards themselves anything. You log what you did, everyone else is asked, and it is settled 48 hours later — approved unless more of them decline than approve. If a few amounts were put forward instead of one, the family picks between them, and with no votes the first one stands.",
  },
  {
    emoji: '✉️',
    title: 'Inviting the rest of the family',
    body: 'Your family has a six-letter code, on this Profile screen under the family name. Anyone who downloads the app and taps Join enters that code and lands in the same competition.',
  },
  {
    emoji: '⚙️',
    title: 'Making it yours',
    body: 'What counts for points is up to your family — edit the Quick Add cards on The Cup to set the things you do and what each is worth. Notifications can be turned off individually in your profile.',
  },
];
