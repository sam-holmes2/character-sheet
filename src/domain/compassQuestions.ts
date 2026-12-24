/**
 * The questions Compass can ask without any AI. Water is easy and fun, Fire is a challenge, Earth is what they believe
 * and where they have been, Air is how they feel and where they are heading.
 *
 * Everyone sees these, so no real person's details. No question assumes a family, a job, money, health or a happy past.
 * Never about food, weight or illness. Fire may be blunt about what they do, never about what they are.
 */
import { calmNames } from './compass';
import type { Change, Choice, CompassMode, OwnWords, Question, Step } from './compass';
import { addDays } from './recurrence';
import type { SheetV2 } from './types';

const skill = (label: string, className: string, say?: string): Choice => ({ label, add: [{ kind: 'skill', class: className }], ...(say ? { say } : {}) });
const value = (name: string): Choice => ({ label: name, add: [{ kind: 'value', name }] });
const need = (label: string, name = label): Choice => ({ label, add: [{ kind: 'need', name }] });
const quest = (title: string, say?: string): Choice => ({ label: title, add: [{ kind: 'quest', title }], ...(say ? { say } : {}) });
const journal = (label: string, why: string): Choice => ({ label, add: [{ kind: 'journal', name: label, why }] });
const own = (hint: string, add: Change[], more: Partial<OwnWords> = {}): OwnWords => ({ hint, slot: '$1', add, ...more });
const typed = (label: string, ask: string, words: OwnWords, picture?: Change): Choice => ({ label, then: { ask, own: words }, ...(picture ? { picture } : {}) });

const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6];
const habit = (title: string): Choice => {
  const on = (label: string, days: number[]): Choice => ({ label, add: [{ kind: 'habit', title, days }] });
  return { label: title, then: { ask: 'How often sounds nice, not noble?', choices: [on('Every day', EVERY_DAY), on('Weekdays', [1, 2, 3, 4, 5]), on('Weekends', [0, 6]), on('Just Sundays', [0])] } };
};

/** A boss by the way it feels, then one true example of it, which becomes its minion. */
const boss = (label: string, creature: string, examples: string[]): Choice => ({
  label,
  picture: { kind: 'enemy', creature },
  then: {
    ask: 'How does it get you?',
    choices: examples.map((name) => ({ label: name, add: [{ kind: 'enemy', creature, minions: [name] }] })),
    own: own('The last time it won', [{ kind: 'enemy', creature, minions: ['$1'] }]),
  },
});

const ally = (label: string, ask: string, picture: string, person: boolean, why: string): Choice =>
  typed(label, ask, own('A name or nickname', [{ kind: 'ally', name: '$1', person, picture, why }], { plain: label }), { kind: 'ally', picture });

/** Something with a year, for Story. */
const dated = (ask: string, kind: 'event' | 'period', year: number): Step => ({
  ask,
  choices: [0, 1].map((ago) => ({ label: ago ? 'Last year' : 'This year', add: [{ kind, title: '$1', name: '$1', date: String(year - ago) }] })),
  own: { hint: `A year, like ${year - 7}`, slot: '$2', add: [{ kind, title: '$1', name: '$1', date: '$2' }], help: `Just the year works best, like ${year - 7}.` },
});

function water(): Question[] {
  return [
    { id: 'w-laugh', soft: true, ask: 'Who makes you laugh the most?', choices: [
      ally('A friend', 'What do you call them?', 'WomanYoungSquare', true, 'Makes me laugh'),
      ally('Someone at home', 'What do you call them?', 'ManAdultSquare', true, 'Makes me laugh'),
      ally('An animal', 'What is their name?', 'DogGolden', false, 'Makes me laugh'),
      ally('Someone made up', 'Who?', 'legacy-lantern', false, 'Makes me laugh'),
    ] },
    { id: 'w-sidekick', soft: true, inline: true, ask: 'Who comes along for the adventure?', choices: [
      ally('Dog', 'Name your sidekick', 'DogGolden', false, 'My loyal sidekick'),
      ally('Cat', 'Name your sidekick', 'CatLong', false, 'My very grand sidekick'),
      ally('Rabbit', 'Name your sidekick', 'Rabbit', false, 'My quick little sidekick'),
    ] },
    { id: 'w-rescue', soft: true, ask: 'Which would you never lend out?', choices: [
      typed('A book', 'Which one?', own('Its title', [{ kind: 'ally', name: '$1', picture: 'legacy-book-grounded-v5', why: 'A book I would never lend out' }], { plain: 'A book' }), { kind: 'ally', picture: 'legacy-book-grounded-v5' }),
      typed('My mug', 'Does it have a name?', own('Mugsy, Old Faithful', [{ kind: 'ally', name: '$1', picture: 'WarmMug', why: 'Nobody else gets to use it' }], { plain: 'My mug' }), { kind: 'ally', picture: 'WarmMug' }),
      typed('Something I play', 'What is it?', own('Guitar, chess set, console', [{ kind: 'ally', name: '$1', picture: 'legacy-lantern', why: 'I would never lend it out' }], { plain: 'Something I play' }), { kind: 'ally', picture: 'legacy-lantern' }),
    ], own: own('Something else', [{ kind: 'ally', name: '$1', picture: 'legacy-lantern', why: 'I would never lend it out' }]) },
    { id: 'w-goodday', soft: true, ask: 'Which one is you on a good day?', choices: [
      skill('The one making everyone laugh', 'Jester'), skill('The one who starts the singing', 'Bard'), skill('The one making something', 'Artist'),
      skill('The one who gets everybody together', 'Summoner'), skill('The one who really listens', 'Shaman'), skill('The one who fixes it', 'Engineer'),
    ] },
    { id: 'w-afternoon', soft: true, ask: 'A whole free afternoon. Where are you?', choices: [
      skill('Somewhere I have never been', 'Pathfinder'), skill('Making a glorious mess', 'Artist'), skill('Taking something apart', 'Engineer'),
      skill('Trying a daft recipe', 'Alchemist'), skill('Playing something with friends', 'Jester'),
    ] },
    { id: 'w-win', soft: true, ask: 'What was your last small win?', choices: [
      typed('I finished something', 'What did you finish?', own('The thing you finished', [{ kind: 'achievement', title: 'Finished $1' }], { say: 'That counts. Finished things are rare.' })),
      typed('I tried something new', 'What did you try?', own('The new thing', [{ kind: 'achievement', title: 'Tried $1' }])),
      typed('I helped someone', 'What did you do?', own('In a few words', [{ kind: 'achievement', title: '$1', why: 'I helped someone' }])),
      typed('I got through a long one', 'What was it?', own('In a few words', [{ kind: 'achievement', title: 'Got through $1' }])),
    ] },
    { id: 'w-proud', ask: 'What do you never brag about, but could?', choices: [
      typed('Something I made', 'What did you make?', own('What you made', [{ kind: 'achievement', title: 'Made $1' }], { say: 'Consider it bragged about.' })),
      typed('Something I learned', 'What did you learn?', own('What you learned', [{ kind: 'achievement', title: 'Learned $1' }])),
      typed('Somewhere I went', 'Where was it?', own('The place', [{ kind: 'achievement', title: 'Went to $1' }])),
    ], own: own('Something else', [{ kind: 'achievement', title: '$1' }]) },
    { id: 'w-joy', soft: true, ask: 'Which tiny joy deserves more room?', choices: [
      habit('A walk with no phone'), habit('Music, loud'), habit('Read ten pages'), habit('Send a friend something silly'), habit('Sit outside with a hot drink'), habit('Doodle for five minutes'),
    ] },
    { id: 'w-soon', ask: 'What would make the next fortnight more fun?', choices: [
      quest('See a friend I miss'), quest('Go somewhere I have never been'), quest('Make something with my hands'), quest('Have an evening with no plans'), quest('Play a game I used to love'),
    ], own: own('Something better', [{ kind: 'quest', title: '$1' }]) },
    { id: 'w-comfort', soft: true, ask: 'You can pack one comfort for a desert island.', choices: [
      need('Proper sleep', 'Good Sleep'), need('Good company', 'Friendship'), need('Peace and quiet', 'Peace'), need('Good food', 'Good Food'), need('Something new to explore', 'Novelty'), need('My own space', 'Privacy'),
    ] },
    { id: 'w-hero', soft: true, ask: 'Which kind of hero would you follow into trouble?', choices: [
      ally('The wise old one', 'Who is yours?', 'ManOlder', false, 'A hero I would follow into trouble'),
      ally('The loveable rogue', 'Who is yours?', 'ManYoungSquare', false, 'A hero I would follow into trouble'),
      ally('The one with all the plans', 'Who is yours?', 'WomanAdult', false, 'A hero I would follow into trouble'),
      ally('The one nobody saw coming', 'Who is yours?', 'WomanYoungSquare', false, 'A hero I would follow into trouble'),
    ] },
    { id: 'w-spark', ask: 'What could you happily talk about for an hour?', own: own('Volcanoes, trains, that one album', [{ kind: 'journal', name: '$1', why: 'I could happily talk for an hour about $1.' }]) },
    { id: 'w-friend', soft: true, ask: 'What do people like having you around for?', choices: [
      value('Kindness'), value('Playfulness'), value('Loyalty'), value('Calm'), value('Curiosity'), value('Generosity'),
    ] },
  ];
}

function fire(sheet: SheetV2, todayIso: string): Question[] {
  const main = sheet.mainQuest;
  const title = main.title.trim();
  const seen = <T extends { sensitive?: boolean }>(rows: readonly T[]) => rows.filter((r) => !r.sensitive);
  const waiting = seen(sheet.quests).filter((q) => q.kind === 'side' && !q.completedDates.length)[0];
  const top = [...seen(sheet.enemies)].sort((a, b) => b.priority - a.priority)[0];
  const topName = top && (top.playerText?.name ?? top.name);
  const held = sheet.inventory.filter((i) => i.kind === 'loot').sort((a, b) => a.priority - b.priority)[0];
  const nextWeek = addDays(todayIso, 7);
  return [
    { id: 'f-fight', ask: 'Which one would you fight for?', choices: [value('Honesty'), value('Freedom'), value('Justice'), value('Loyalty'), value('Fairness'), value('Independence'), value('Kindness')] },
    { id: 'f-lose', ask: 'Which would hurt most to lose?', choices: [value('Curiosity'), value('Creativity'), value('Adventure'), value('Compassion'), value('Wonder'), value('Hope'), value('Playfulness')] },
    { id: 'f-hold', ask: 'When it gets hard, what do you want to be known for?', choices: [value('Courage'), value('Perseverance'), value('Integrity'), value('Patience'), value('Responsibility'), value('Discipline')] },
    { id: 'f-enemy', ask: 'Which one beats you most often?', choices: [
      boss('Putting it off', 'wraith', ['Tidying instead of starting', 'Leaving a message for days', '“Tomorrow”, all week']),
      boss('One more, then one more', 'werewolf', ['One more episode at midnight', 'Refreshing the same three apps', 'Buying things I did not plan to']),
      boss('Needing it done my way', 'mind-flayer', ['Redoing what someone else did', 'Not handing things over', 'Rewriting the plan the night before']),
      boss('Snapping at people', 'troll', ['A sharp reply I regret', 'Arguing with strangers online', 'Going quiet to make a point']),
      boss('Drifting on autopilot', 'zombie', ['Opening my phone without deciding to', 'Reading the same page three times', 'Missing half of what someone said']),
      boss('The shiny new thing', 'siren', ['A new project before the last is done', 'Saying yes to everything', 'Doing the fun bit and leaving the rest']),
    ] },
    { id: 'f-please', ask: 'Which one costs you the most?', choices: [
      boss('Being who they want me to be', 'mimic', ['Saying yes, then dreading it', 'Laughing when it was not funny', 'Checking how a message landed']),
      boss('Measuring myself against others', 'beholder', ['Feeling behind when a friend does well', 'Scrolling other people’s holidays', 'Keeping score']),
      boss('It has to be perfect', 'hydra', ['Rewriting the first line ten times', 'Showing nobody until it is ready', 'Starting over instead of finishing']),
      boss('Not quite telling the truth', 'basilisk', ['“Nearly done” when I have not started', 'Saying yes when I mean no', 'Telling myself it does not matter']),
    ] },
    ...(title ? [
      { id: 'f-still', ask: `“${title}”. Still the one?`, choices: [
        { label: 'Still the one', say: 'Then it gets your next free hour.' },
        typed('Yes, but smaller', 'What is the smaller version?', own('The version you could finish', [{ kind: 'main_quest', title: '$1' }], { say: 'Smaller is how it gets done.' })),
        typed('No, it has changed', 'What is it now?', own('Say it in one line', [{ kind: 'main_quest', title: '$1' }], { say: 'Changing your mind is allowed.' })),
      ] },
      { id: 'f-next', ask: `“${title}”. What could you do about it in ten minutes?`, choices: [
        { label: 'Ask someone for help', add: [{ kind: 'main_quest', nextStep: 'Ask someone for help' }] },
        { label: 'Do the first, worst bit', add: [{ kind: 'main_quest', nextStep: 'Do the first, worst bit for ten minutes' }] },
        { label: 'Write down what is in the way', add: [{ kind: 'main_quest', nextStep: 'Write down what is in the way' }] },
      ], own: own('Something else', [{ kind: 'main_quest', nextStep: '$1' }]) },
      ...(main.doneWhen?.trim() ? [] : [{ id: 'f-done', ask: `“${title}”. How will you know you have done it?`, own: own('I will know when', [{ kind: 'main_quest', doneWhen: '$1' }], { say: 'Now it has a finish line.' }) }]),
      ...(main.whyItMatters?.trim() ? [] : [{ id: 'f-why', ask: `Why “${title}”, honestly?`, own: own('The real reason', [{ kind: 'main_quest', why: '$1' }]) }]),
    ] : [
      { id: 'f-main', ask: 'A year from now, what would you be gutted not to have done?', choices: [
        typed('Made something of my own', 'What is it?', own('Say it in one line', [{ kind: 'main_quest', title: '$1' }], { say: 'Good. Said out loud, it is real.' })),
        typed('Changed how I spend my days', 'To what?', own('Say it in one line', [{ kind: 'main_quest', title: '$1' }])),
        typed('Got closer to someone', 'How would you put it?', own('Say it in one line', [{ kind: 'main_quest', title: '$1' }])),
        typed('Learned something hard', 'What is it?', own('Say it in one line', [{ kind: 'main_quest', title: 'Learn $1' }])),
      ] },
    ]),
    { id: 'f-putoff', ask: 'What are you putting off?', choices: [
      typed('A conversation', 'What needs saying?', own('What it is about', [{ kind: 'quest', title: 'Have the conversation about $1' }], { say: 'It is usually shorter than the dread.' })),
      typed('A decision', 'Between what and what?', own('This or that', [{ kind: 'quest', title: 'Decide: $1' }])),
      typed('Something dull', 'Name it.', own('The dull thing', [{ kind: 'quest', title: '$1', nextStep: 'Ten minutes, then stop' }])),
      typed('Starting', 'Starting what?', own('The thing itself', [{ kind: 'quest', title: 'Start $1', nextStep: 'The first two minutes' }])),
    ] },
    ...(waiting ? [{ id: `f-waiting-${waiting.id}`, ask: `“${waiting.title}” is still waiting. What is true?`, choices: [
      { label: 'I will do it this week', add: [{ kind: 'move_quest', name: waiting.title, date: nextWeek }], say: 'A week from today, then.' },
      typed('It is too big', 'What is the first small bit?', own('Something you could do today', [{ kind: 'change', name: waiting.title, nextStep: '$1' }])),
      { label: 'I do not really want it', add: [{ kind: 'remove', name: waiting.title }], say: 'Letting it go is a decision too.' },
    ] }] : []),
    ...(top ? [{ id: `f-top-${top.id}`, ask: `Did you get one past ${calmNames(topName ?? '', sheet)} this week?`, choices: [
      { label: 'A small one', add: [{ kind: 'hit', name: topName, amount: 5 }], say: 'Small ones add up.' },
      { label: 'A big one', add: [{ kind: 'hit', name: topName, amount: 15 }], say: 'It felt that.' },
      { label: 'It won this week', say: 'Fair. One week is not the war.' },
    ] }] : []),
    ...(held ? [{ id: `f-act-${held.id}`, ask: `You said ${held.name} matters. When did you last act on it?`, choices: [
      { label: 'Today', say: 'Then it is true.' },
      typed('This week', 'What did you do?', own('In a few words', [{ kind: 'achievement', title: '$1', why: held.name }])),
      typed('I cannot remember', 'What is one small way to, this week?', own('One small way', [{ kind: 'quest', title: '$1', nextStep: `For ${held.name}` }], { say: 'That is how it comes back.' })),
    ] }] : []),
    { id: 'f-braver', ask: 'Which one do you need more of right now?', choices: [
      skill('Do the scary thing', 'Barbarian'), skill('Trust what I want', 'Rogue'), skill('Stand by my principles', 'Knight'), skill('Make the call, even unsure', 'Captain'), skill('Go after the thing that matters', 'Hunter'), skill('Stay with discomfort', 'Monk'),
    ] },
    { id: 'f-no', ask: 'What do you need to say no to?', own: own('Be specific', [{ kind: 'quest', title: 'Say no to $1' }], { say: 'A no there is a yes somewhere better.' }) },
    { id: 'f-through', soft: true, ask: 'What has got you through hard days before?', choices: [value('Hope'), value('Patience'), value('Perseverance'), value('Kindness')] },
    { id: 'f-corner', soft: true, ask: 'Who is in your corner?', own: own('A name or nickname', [{ kind: 'ally', name: '$1', person: true, picture: 'SeatedListener', why: 'In my corner' }]) },
    { id: 'f-easier', soft: true, ask: 'What would make today a bit easier?', choices: [need('Rest'), need('Company', 'Support'), need('Quiet', 'Peace'), need('Fresh air', 'Time Outdoors')] },
  ];
}

function earth(todayIso: string): Question[] {
  const year = Number(todayIso.slice(0, 4));
  return [
    { id: 'e-steady', soft: true, ask: 'What keeps you steady?', choices: [need('Good Sleep'), need('Time Outdoors'), need('Movement'), need('My people', 'Belonging'), need('Routine', 'Predictable Routine'), need('Time alone', 'Time of My Own')] },
    { id: 'e-first-to-go', ask: 'When life gets busy, what goes first?', choices: [need('Rest'), need('Friends', 'Friendship'), need('Proper meals', 'Good Food'), need('A tidy space', 'Useful Space'), need('Quiet', 'Quiet Focus'), need('Fun', 'Novelty')] },
    { id: 'e-protect', ask: 'What are you protecting at the moment?', choices: [need('My time', 'Time of My Own'), need('My peace', 'Peace'), need('My say in things', 'Autonomy'), need('My privacy', 'Privacy'), need('My footing', 'Stability')] },
    { id: 'e-chapter', ask: 'If life right now were a chapter, what is it called?', choices: ['Starting again', 'Building something', 'Holding steady', 'Finding out'].map((name): Choice => ({ label: name, then: fillTitle(dated('When did it begin?', 'period', year), name) })), own: { hint: 'Your own title', slot: '$1', then: dated('When did it begin?', 'period', year) } },
    { id: 'e-turning', ask: 'Which moment changed the way things went?', choices: [
      { label: 'I moved', then: { ask: 'Where to?', own: { hint: 'The place', slot: '$1', then: fillTitle(dated('When was that?', 'event', year), 'Moved to $1') } } },
      { label: 'I met someone', then: { ask: 'Who?', own: { hint: 'A name or nickname', slot: '$1', then: fillTitle(dated('When was that?', 'event', year), 'Met $1') } } },
      { label: 'I started something', then: { ask: 'What was it?', own: { hint: 'What you started', slot: '$1', then: fillTitle(dated('When was that?', 'event', year), 'Started $1') } } },
      { label: 'I walked away', then: { ask: 'From what?', own: { hint: 'As much as you want to say', slot: '$1', then: fillTitle(dated('When was that?', 'event', year), 'Walked away from $1') } } },
    ] },
    { id: 'e-belief', ask: 'Which one do you live by?', choices: [
      { label: 'Leave things better than you found them', add: [{ kind: 'value', name: 'Contribution', why: 'Leave things better than you found them.' }] },
      { label: 'Keep your word', add: [{ kind: 'value', name: 'Integrity', why: 'Keep your word.' }] },
      { label: 'Try it and see', add: [{ kind: 'value', name: 'Curiosity', why: 'Try it and see.' }] },
      { label: 'Do it properly or not at all', add: [{ kind: 'value', name: 'Craft', why: 'Do it properly.' }] },
      { label: 'Everyone gets a fair go', add: [{ kind: 'value', name: 'Fairness', why: 'Everyone gets a fair go.' }] },
    ], own: own('A rule of your own', [{ kind: 'value', name: '$1' }]) },
    { id: 'e-story', ask: 'Which old story do you still tell yourself?', choices: [
      boss('It has to be perfect', 'hydra', ['Rewriting the first line ten times', 'Showing nobody until it is ready', 'Starting over instead of finishing']),
      boss('People will let me down', 'lich', ['Not asking for help', 'Looking for the catch', 'Keeping good news to myself']),
      boss('I’m fine, honestly', 'skeleton', ['Saying “fine” before I have checked', 'Leaving the letter unopened', 'Changing the subject']),
      boss('That’s just how I am', 'golem', ['Saying no before hearing the idea', 'Doing it the old way because it is the old way', 'Getting cross when plans change']),
    ] },
    { id: 'e-taught', soft: true, ask: 'What did someone teach you that stuck?', own: own('In their words, if you can', [{ kind: 'journal', name: '$1', why: 'Something I was taught that stuck: $1' }]) },
    { id: 'e-longest', ask: 'What have you stuck at the longest?', own: own('The thing you kept doing', [{ kind: 'achievement', title: 'Stuck at $1' }], { say: 'Staying is a skill.' }) },
    { id: 'e-rhythm', soft: true, ask: 'Which small thing would steady the day?', choices: [habit('Make the bed'), habit('Ten minutes outside'), habit('Write tomorrow’s one thing'), habit('Phone away by ten'), habit('Stretch while the kettle boils')] },
    { id: 'e-tank', ask: 'Which one sounds like you under pressure?', choices: [skill('I protect my people', 'Guardian'), skill('I hold my ground', 'Knight'), skill('I sit with it', 'Monk'), skill('I keep the faith', 'Paladin'), skill('I find another way to see it', 'Illusionist')] },
    { id: 'e-ring', soft: true, ask: 'Who would pick up at two in the morning?', own: own('A name or nickname', [{ kind: 'ally', name: '$1', person: true, picture: 'SeatedListener', why: 'Would pick up at two in the morning' }], { say: 'Worth a lot, that.' }) },
    { id: 'e-home', soft: true, ask: 'Where do you feel most at home?', own: own('A real place', [{ kind: 'ally', name: '$1', picture: 'legacy-lantern', why: 'Where I feel most at home' }]) },
  ];
}

/** Gives a dated step its title, keeping any gap still to be filled inside it. */
function fillTitle(step: Step, title: string): Step {
  return JSON.parse(JSON.stringify(step), (_key, v: unknown) => (v === '$1' ? title : v)) as Step;
}

function air(): Question[] {
  const reading = (label: string, measure: string, amount: number, say?: string): Choice => ({ label, add: [{ kind: 'check_in', name: measure, measure, amount }], ...(say ? { say } : {}) });
  const part = (name: string, wants: string[]): Choice => ({ label: `The ${name}`, then: {
    ask: `What does the ${name} want for you?`,
    choices: wants.map((w) => journal(w, `The ${name} is loud today. It wants this for me: ${w.toLowerCase()}.`)),
    own: own('In its own words', [{ kind: 'journal', name: '$1', why: `The ${name} is loud today. It wants this for me: $1` }]),
  } });
  return [
    { id: 'a-head', soft: true, ask: 'What is your head like right now?', choices: [reading('Clear', 'clarity', 85), reading('Busy', 'clarity', 50), reading('Foggy', 'clarity', 35), reading('Loud', 'clarity', 20, 'Thanks for saying. No rush with any of this.')] },
    { id: 'a-weather', soft: true, ask: 'If your mood were weather?', choices: [reading('Sunny', 'health', 85), reading('Bright spells', 'health', 65), reading('Grey', 'health', 40), reading('Stormy', 'health', 20, 'Thanks for saying. Storms pass, and you can stop here if you like.')] },
    { id: 'a-part', ask: 'Which part of you is loudest today?', choices: [
      part('Worrier', ['To keep me safe', 'To be ready for anything', 'A bit of certainty']),
      part('Critic', ['To do well', 'Not to be laughed at', 'To be proud of me']),
      part('Planner', ['A clear run at things', 'Not to forget', 'A bit of control']),
      part('Runaway', ['A rest', 'Something new', 'Some room to breathe']),
    ] },
    { id: 'a-ten', soft: true, ask: 'What would you at ten be amazed by now?', own: own('They would not believe', [{ kind: 'journal', name: '$1', why: 'Ten-year-old me would be amazed by $1.' }]) },
    { id: 'a-year', ask: 'You, a year from now, sends one message. What does it say?', choices: ['Keep going', 'Slow down', 'Ring them', 'You were ready'].map((m) => journal(m, `A message from me, a year from now: “${m}.”`)), own: own('One line', [{ kind: 'journal', name: '$1', why: 'A message from me, a year from now: “$1”' }]) },
    { id: 'a-wander', ask: 'Where does your mind go when nothing is happening?', choices: [
      boss('Back over old conversations', 'ghost', ['Replaying it at night', 'Rewriting what I should have said', '“What if”, for an hour']),
      boss('To what might go wrong', 'gargoyle', ['Checking in case something is wrong', 'Planning for things that never happen', 'Not sitting still on a day off']),
      boss('Nowhere, I just scroll', 'zombie', ['Opening my phone without deciding to', 'Losing an evening to it', 'Missing half of what someone said']),
      typed('Somewhere good', 'Where?', own('Wherever it goes', [{ kind: 'journal', name: '$1', why: 'When nothing is happening, my mind goes to $1.' }])),
    ] },
    { id: 'a-decide', ask: 'What do you keep going back and forth on?', own: own('This or that', [{ kind: 'quest', title: 'Decide: $1', nextStep: 'Write down what each one costs' }]) },
    { id: 'a-more', ask: 'What do you want more of this month?', choices: [need('Quiet', 'Peace'), need('Company', 'Friendship'), need('Something new', 'Novelty'), need('Time to think', 'Quiet Focus'), need('Being listened to', 'Being Heard'), need('A reason', 'Purpose')] },
    { id: 'a-self', soft: true, ask: 'When do you feel most like yourself?', choices: [journal('On my own', 'I feel most like myself on my own.'), journal('With my people', 'I feel most like myself with my people.'), journal('Making something', 'I feel most like myself when I am making something.'), journal('Outdoors', 'I feel most like myself outdoors.')], own: own('Somewhere else', [{ kind: 'journal', name: '$1', why: 'I feel most like myself when: $1' }]) },
    { id: 'a-lead', ask: 'Which one would clear your head?', choices: [skill('Act on what I already know', 'Wizard'), skill('Plan the way ahead', 'Pathfinder'), skill('Say what I need', 'Herald'), skill('Just make the call', 'Captain')] },
    { id: 'a-think', soft: true, ask: 'Who helps you think straight?', own: own('A name or nickname', [{ kind: 'ally', name: '$1', person: true, picture: 'SeatedListener', why: 'Helps me think straight' }]) },
    { id: 'a-notice', soft: true, ask: 'What is one good thing you noticed lately?', own: own('Small counts', [{ kind: 'journal', name: '$1', why: 'A good thing I noticed: $1' }]) },
    { id: 'a-carry', ask: 'What could you put down for a week?', own: own('It will still be there after', [{ kind: 'quest', title: 'Put down $1 for a week' }]) },
  ];
}

export function builtIn(mode: CompassMode, sheet: SheetV2, todayIso: string): Question[] {
  switch (mode) {
    case 'water': return water();
    case 'fire': return fire(sheet, todayIso);
    case 'earth': return earth(todayIso);
    case 'air': return air();
  }
}
