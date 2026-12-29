// ─────────────────────────────────────────────────────────────────
// Side Quests
//
// Once a month the family is handed one odd thing to go and do. First
// person to do it takes the points; everyone else gets nothing, which is
// the whole joke. A quest stays open until somebody claims it or the
// next one lands.
//
// Some quests carry a `pick`: a list the notifier draws from, so the
// same quest arrives as "eat Georgian food" one year and "eat Peruvian
// food" the next. The drawn word is stored on the quest row, not
// recomputed, so the family keeps reading the same sentence all month.
// ─────────────────────────────────────────────────────────────────

export const QUEST_POINTS = 60;

export type SideQuest = {
  key: string;
  emoji: string;
  /** Short enough for a push title. {pick} is replaced by the draw. */
  title: string;
  /** What actually counts, in a sentence. */
  blurb: string;
  /** Drawn from when the quest goes out. */
  pick?: string[];
  /**
   * 'first'  — first person to claim it takes the points. The default.
   * 'vote'   — everyone has a week to enter, then the family votes and
   *            the winner takes it. The voting half is not built yet, so
   *            these are kept out of the monthly draw for now.
   */
  mode?: 'first' | 'vote';
};

export const SIDE_QUESTS: SideQuest[] = [
  {
    key: 'cuisine',
    emoji: '🍜',
    title: 'Eat {pick} food',
    blurb: 'A restaurant, a takeaway or your own kitchen. Tell us what you ordered and whether you would do it again.',
    pick: [
      'Ethiopian', 'Georgian', 'Peruvian', 'Filipino', 'Lebanese',
      'Sri Lankan', 'Oaxacan', 'Malaysian', 'Nigerian', 'Korean',
      'Burmese', 'Portuguese', 'Vietnamese', 'Turkish', 'Salvadoran',
    ],
  },
  {
    key: 'summit',
    emoji: '⛰️',
    title: 'A photo from the top of something',
    blurb: 'A mountain, a hill, a water tower, the top floor of a parking garage. It has to be a view you climbed to.',
  },
  {
    key: 'sunrise',
    emoji: '🌅',
    title: 'Watch the sun come up',
    blurb: 'Outside, awake, facing east. A photo of the sky with a timestamp settles any argument.',
  },
  {
    key: 'cold-water',
    emoji: '🧊',
    title: 'Get in water cold enough to swear',
    blurb: 'A lake, the sea, or the last two minutes of a shower. Video or it did not happen.',
  },
  {
    key: 'letter',
    emoji: '✉️',
    title: 'Mail somebody a paper letter',
    blurb: 'Handwritten, stamped, actually posted. It counts when whoever got it says so.',
  },
  {
    key: 'recreate',
    emoji: '📸',
    title: 'Recreate an old family photo',
    blurb: 'Same pose, same angle, decades later. Post both side by side.',
  },
  {
    key: 'from-memory',
    emoji: '🥘',
    title: 'Cook something from memory',
    blurb: 'Something that was made for you growing up, with no recipe in front of you. Tell us how close you got.',
  },
  {
    key: 'least-talked',
    emoji: '📞',
    title: 'Call whoever you have talked to least',
    blurb: 'Not a text. An actual call, at least fifteen minutes. They have to confirm it.',
  },
  {
    key: 'own-town',
    emoji: '🗺️',
    title: 'Go somewhere in your own town you have never been',
    blurb: 'It has to be somewhere you could have gone a hundred times and never did. Photo of you there.',
  },
  {
    key: 'milky-way',
    emoji: '⭐️',
    title: 'Get somewhere dark enough to see the Milky Way',
    blurb: 'Away from the lights, eyes adjusted. A long-exposure photo is the proof.',
  },
  {
    key: 'hated-food',
    emoji: '🫑',
    title: 'Eat something you have always said you hate',
    blurb: 'A real portion, not a bite. Report honestly whether you were wrong.',
  },
  {
    key: 'sing',
    emoji: '🎤',
    title: 'Sing where strangers can hear you',
    blurb: 'Karaoke, a choir, a open mic, the car with the windows down at a red light. Audio required.',
  },
  {
    key: 'ten-miles',
    emoji: '🚶',
    title: 'Cover ten miles on foot in one day',
    blurb: 'Walk, run or limp it. A screenshot of the day total ends it.',
  },
  {
    key: 'made-by-hand',
    emoji: '🧵',
    title: 'Make or fix something with your hands',
    blurb: 'Mend it, build it, sew it, solder it. Before and after photos.',
  },
  {
    key: 'whole-book',
    emoji: '📖',
    title: 'Finish a whole book',
    blurb: 'Start to end, this month. Tell us what it was and whether it was any good.',
  },
  {
    key: 'strangers-coffee',
    emoji: '☕️',
    title: 'Pay for the person behind you',
    blurb: 'Coffee, groceries, a toll. Say nothing to them and tell us here instead.',
  },
  {
    key: 'learn-and-show',
    emoji: '🪄',
    title: 'Learn something well enough to show it off',
    blurb: 'A card trick, a chord, juggling, a word in a new language. Video of you doing it.',
  },
  {
    key: 'dog',
    emoji: '🐕',
    title: 'Get a photo with {pick}',
    blurb: 'Not your own. Ask the owner first, and do not come back with the wrong breed.',
    pick: [
      'a golden retriever', 'a dachshund', 'a great dane', 'a corgi',
      'a husky', 'a pug', 'a border collie', 'a greyhound',
      'a basset hound', 'a german shepherd', 'a bernese mountain dog',
      'a chihuahua', 'a labrador', 'a poodle the size of a pony',
    ],
  },
  {
    key: 'coolest-rock',
    emoji: '🪨',
    title: 'Find the coolest rock',
    blurb: 'One week to find it and post the photo. Then the family votes, and the best rock takes the points.',
    mode: 'vote',
  },
  {
    key: 'dawn-swim',
    emoji: '🚲',
    title: 'Do something you last did as a kid',
    blurb: 'Climb a tree, skip a stone, ride a bike with no hands, go down a slide. Evidence, please.',
  },
];

/** The quest copy with its draw filled in. */
export function questTitle(title: string, detail?: string | null) {
  return title.replace('{pick}', detail?.trim() || 'something new');
}

export function questByKey(key: string) {
  return SIDE_QUESTS.find((q) => q.key === key) ?? null;
}
