/**
 * CS-164: which part of what the sheet knows goes with each message. `whatToSend` is the only place that decides,
 * so a better way of choosing can replace it. It works on the device and costs no extra request. Everything here
 * is an addition: facts and chats are never shortened, merged or removed to save space, only left out of one message.
 */
export const FACT_KINDS = ['person', 'plan', 'avoid', 'now', 'other'] as const;
export type FactKind = (typeof FACT_KINDS)[number];

export interface KnownFact {
  id: string;
  text: string;
  /** When and where it was said, and the player's own words. */
  at: string;
  chatId: string;
  said: string;
  /** Missing on facts saved before 2.0.3. */
  kind?: FactKind;
  /** Plans only: the day it is for. */
  day?: string;
  /** Plans only: when it starts that day, as HH:MM. */
  time?: string;
  /** Plans only: what the sheet could send afterwards, in the voice they chose. */
  ask?: string;
  /** Plans only: it matters a lot to them, so it stays open until they say how it went. */
  big?: boolean;
  /** Health, grief, relationships or money, kept because they said yes. */
  sensitive?: boolean;
  /** Plans only: when the sheet last asked how it went, and how often. */
  askedAt?: string;
  asks?: number;
  /** Plans only: closed. It is not raised again after that. */
  settled?: string;
}

/** What one reply noticed, before it is saved. */
export type Learned = Pick<KnownFact, 'text' | 'kind' | 'day' | 'time' | 'ask' | 'big' | 'sensitive'>;

/**
 * One stretch of a chat in a few lines. The last reply in a stretch writes it from the words themselves, never from
 * an older summary, so nothing drifts however long a chat runs. It only saves sending those words, which stay saved.
 */
export interface ChatSummary {
  chatId: string;
  /** When the stretch began, which names it within its chat. */
  from: string;
  /** The last message it covers. */
  at: string;
  /** What a later sitting may start from: nothing sensitive the player has not agreed to. */
  text: string;
  /** The summary as written, when that differs, and the sensitive things said. Used only in the same sitting. */
  full?: string;
  sensitive?: string[];
}

interface Said {
  from: 'me' | 'ai';
  text: string;
  at: string;
}

/** About 50 facts, or 1,000 tokens. Up to this much everything is sent; past it, what fits the moment and then the newest. */
const FACT_CHARS = 4_000;
const TOPICS = 20;
/** Several quiet hours end a sitting. Within one, a stretch also ends once it is this long. */
export const SITTING_GAP_MS = 4 * 3_600_000;
const STRETCH_MESSAGES = 24;
const STRETCH_CHARS = 6_000;
/** Older summaries sent: those from this sitting, the last one before it, and any that touch what was just said. */
const SITTING_SUMMARIES = 4;
const RECALLED_SUMMARIES = 2;
/** Messages kept in front of a new stretch so it does not begin mid-thought, or where no summary was written. */
const OVERLAP = 4;
const UNSUMMARISED = 10;
/** When to ask how something went: this long after it starts, or from the evening if no time was given. */
const OVER_AFTER_HOURS = 2;
const EVENING = '17:00';
/** Something big that got no answer is asked about once more, not straight away, then waits for them. */
const ASK_AGAIN_DAYS = 3;
const BIG_ASKS = 2;
const DAY_MS = 86_400_000;

/** Facts saved without a kind still must not lose a bereavement or a "please don't bring it up". */
const TENDER = /\b(died|dead|death|passed away|funeral|grie(f|ving)|miscarr\w*|bereave\w*|lost (my|their|his|her)|do(es)?(n.?t| not) (want|like) to (talk|discuss|be asked)|do(es)?(n.?t| not) (mention|bring|ask|joke)|never (mention|bring|ask|joke)|avoid|hates? (being|it when))\b/i;

const COMMON = new Set('about after again all also and any are back because been before being but came can come could day did does doing done down each even every feel few for from get gets getting going gonna good got had has have her here him his how into its just know lately less let like likes little lot loves made make making maybe might more most much need new not now off old one only other our out over own put really right said same say see she should some soon still such than that thats the their them then there these they thing things think this those time today told tomorrow too two use used very want wants was way week well went were what when where which while who why will with would yeah yes yesterday yet you your'.split(' '));
const SAME_THING: Record<string, string> = { mother: 'mum', mam: 'mum', mom: 'mum', father: 'dad', job: 'work', boss: 'work', manager: 'work', office: 'work', kid: 'child', children: 'child', son: 'child', daughter: 'child', wife: 'partner', husband: 'partner', girlfriend: 'partner', boyfriend: 'partner' };
const root = (word: string) => {
  const w = word.toLowerCase().replace(/['’]s?$/, '');
  if (SAME_THING[w]) return SAME_THING[w];
  const cut = w.length > 5 ? w.replace(/(ing|ed|es|s)$/, '') : w.length > 3 ? w.replace(/([^s])s$/, '$1') : w;
  return SAME_THING[cut] ?? cut;
};
const wordsOf = (text: string) => (text.match(/[\p{L}][\p{L}'’]{2,}/gu) ?? []).filter((w) => !COMMON.has(w.toLowerCase()));
const roots = (text: string) => new Set(wordsOf(text).map(root));
/** Capitalised words, bar an ordinary first word: enough to link "my sister" to the facts that use her name. */
const namesIn = (text: string) => wordsOf(text).filter((w) => /^\p{Lu}/u.test(w)).map(root);
const meets = (a: ReadonlySet<string>, b: ReadonlySet<string>) => [...a].filter((w) => b.has(w)).length;

/** Small models get weekdays wrong, so they are worked out here. */
const dayName = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
/** Short enough for a model to copy back. */
export const codeOf = (f: KnownFact) => f.id.replace(/[^a-z0-9]/gi, '').slice(-6);
const asLine = (f: KnownFact, note = '') => `- ${f.at.slice(0, 10)}: ${f.text}${f.day ? ` (for ${dayName(f.day)}${f.time ? ` at ${f.time}` : ''})` : ''}${note}`;
const lines = (facts: readonly KnownFact[]) => facts.map((f) => asLine(f, f.settled ? ' (already talked about, do not ask again)' : f.kind === 'plan' ? ' (that moment has passed, so leave it unless they bring it up)' : '')).join('\n');
/** Something to be careful with, whether it was sorted that way or saved before facts had kinds. */
export const isTender = (f: KnownFact) => f.kind === 'avoid' || (!f.kind && TENDER.test(f.text));

export interface OpenThreads {
  /** Ask how it went, now. Big things first. */
  due: KnownFact[];
  ahead: KnownFact[];
  /** Big, asked about, and not answered yet. */
  waiting: KnownFact[];
}

/**
 * Things going on in their life. A small one is asked about the same day, once it is over, or not at all: a
 * question that comes days later reads as clutter. A big one stays open until they say how it went. Scheduled
 * messages can start from `due` too.
 */
export function openThreads(facts: readonly KnownFact[], todayIso: string, nowTime: string): OpenThreads {
  const over = (f: KnownFact) => {
    const day = f.day ?? f.at.slice(0, 10);
    if (day !== todayIso || !f.day) return day < todayIso;
    const [h, m] = (f.time ?? '').split(':');
    return nowTime >= (f.time ? `${String(Number(h) + OVER_AFTER_HOURS).padStart(2, '0')}:${m}` : EVENING);
  };
  const rested = (f: KnownFact) => !f.askedAt || ((f.asks ?? 0) < BIG_ASKS && Date.parse(todayIso) - Date.parse(f.askedAt.slice(0, 10)) >= ASK_AGAIN_DAYS * DAY_MS);
  const when = (f: KnownFact) => `${f.day ?? f.at.slice(0, 10)} ${f.time ?? EVENING}`;
  const open = facts
    .filter((f) => f.kind === 'plan' && !f.settled && (f.big || (!!f.day && f.day >= todayIso)))
    .sort((a, b) => when(a).localeCompare(when(b)));
  return {
    due: open.filter((f) => over(f) && rested(f)).reverse().sort((a, b) => Number(!!b.big) - Number(!!a.big)),
    ahead: open.filter((f) => !over(f)),
    waiting: open.filter((f) => over(f) && !rested(f)),
  };
}

/** After asking how something went. That closes a small thing; a big one stays open for the answer. */
export function noteAsked(facts: readonly KnownFact[], codes: readonly string[], at: string): KnownFact[] {
  return facts.map((f) => (f.kind !== 'plan' || f.settled || !codes.includes(codeOf(f)) ? f : { ...f, askedAt: at, asks: (f.asks ?? 0) + 1, ...(f.big ? {} : { settled: at }) }));
}

/** Closes what they have told the sheet about. The fact itself stays. */
export function settleThreads(facts: readonly KnownFact[], codes: readonly string[], at: string): KnownFact[] {
  return facts.map((f) => (f.kind === 'plan' && !f.settled && codes.includes(codeOf(f)) ? { ...f, settled: at } : f));
}

interface Stretch {
  from: string;
  messages: Said[];
  /** Follows the one before without a long gap. */
  sameSitting: boolean;
}

/** Cuts a chat where it pauses, or where it has grown long. A chat only grows, so a finished stretch never changes. */
export function stretchesOf(messages: readonly Said[]): Stretch[] {
  const all: Stretch[] = [];
  let used = 0;
  messages.forEach((m, i) => {
    const gap = i > 0 && Date.parse(m.at) - Date.parse(messages[i - 1].at) >= SITTING_GAP_MS;
    const now = all[all.length - 1];
    // A question and its answer stay together.
    if (!now || gap || (m.from === 'me' && (now.messages.length >= STRETCH_MESSAGES || used >= STRETCH_CHARS))) {
      all.push({ from: m.at, messages: [m], sameSitting: i > 0 && !gap });
      used = m.text.length;
    } else {
      now.messages.push(m);
      used += m.text.length;
    }
  });
  return all;
}

export interface Sent {
  /** Everything about them for the instructions, already laid out. */
  notes: string;
  /** What to ask about in this reply, when a chat has just begun. */
  askNow?: string;
  messages: Said[];
}

export function whatToSend({ facts, summaries = [], chatId, messages, todayIso, nowTime }: {
  facts: readonly KnownFact[];
  summaries?: readonly ChatSummary[];
  chatId?: string;
  messages: readonly Said[];
  todayIso: string;
  /** HH:MM on their clock. */
  nowTime: string;
}): Sent {
  const oldestFirst = [...facts].sort((a, b) => a.at.localeCompare(b.at));
  const { due, ahead, waiting } = openThreads(facts, todayIso, nowTime);
  const open = new Set([...due, ...ahead, ...waiting]);
  const thread = (state: string) => (f: KnownFact) => `- [${codeOf(f)}] ${state}${f.big ? ', matters a lot' : ''}${asLine(f).slice(1)}`;
  const tender = oldestFirst.filter(isTender);
  const rest = oldestFirst.filter((f) => !isTender(f) && !open.has(f));

  let chosen = rest;
  if (lines(rest).length > FACT_CHARS) {
    // What they just said counts most; the turn before it keeps "yes" and "how is she?" on the same subject.
    const now = roots(messages.slice(-1).map((m) => m.text).join(' '));
    const before = roots(messages.slice(-3, -1).map((m) => m.text).join(' '));
    const known = rest.map((f) => ({ f, words: roots(f.text) }));
    const direct = known.map(({ f, words }) => ({ f, score: meets(words, now) * 3 + meets(words, before) }));
    const linked = new Set(direct.filter((x) => x.score > 0).flatMap((x) => namesIn(x.f.text)));
    let used = 0;
    const picked = new Set(direct
      .map(({ f, score }, i) => ({ f, i, score: score + (namesIn(f.text).some((n) => linked.has(n)) ? 1 : 0) }))
      .sort((a, b) => b.score - a.score || b.i - a.i)
      .filter(({ f }) => (used += asLine(f).length) <= FACT_CHARS)
      .map((x) => x.f));
    chosen = rest.filter((f) => picked.has(f));
  }
  const sent = new Set(chosen);
  const left = rest.filter((f) => !sent.has(f)).reverse();
  // Names first, then other telling words, newest first, each once.
  const telling = left.flatMap((f) => wordsOf(f.text));
  const seen = new Set<string>();
  const topics = [...telling.filter((w) => /^\p{Lu}/u.test(w)), ...telling].filter((w) => !seen.has(root(w)) && seen.add(root(w))).slice(0, TOPICS);

  const stretches = stretchesOf(messages);
  const at = stretches.length - 1;
  const current = stretches[at] ?? { from: '', messages: [], sameSitting: false };
  let sittingFrom = at;
  while (sittingFrom > 0 && stretches[sittingFrom].sameSitting) sittingFrom -= 1;
  const summaryOf = (s: Stretch) => summaries.find((x) => x.chatId === chatId && x.from === s.from);
  const sitting = stretches.slice(Math.max(sittingFrom, at - SITTING_SUMMARIES), Math.max(at, 0)).map(summaryOf).filter((s) => !!s);
  // A chat from before summaries, or a reply that left it out: the words themselves go instead.
  const before = stretches[at - 1];
  const unsummarised = !!before && !summaryOf(before)?.text && !summaryOf(before)?.full;
  const lead = before && (current.sameSitting || unsummarised) ? before.messages.slice(-(unsummarised ? UNSUMMARISED : OVERLAP)) : [];

  const past = summaries.filter((s) => s.text && !(s.chatId === chatId && s.from >= (stretches[sittingFrom]?.from ?? ''))).sort((a, b) => b.at.localeCompare(a.at));
  const lately = roots(messages.slice(-1).map((m) => m.text).join(' '));
  const recalled = past.slice(1).map((s) => ({ s, score: meets(roots(s.text), lately) })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, RECALLED_SUMMARIES).map((x) => x.s);
  const earlier = [...recalled, ...past.slice(0, 1)].sort((a, b) => a.at.localeCompare(b.at));
  const notes = [
    `WHAT YOU KNOW ABOUT THEM (a later line beats an earlier one)\n${lines(chosen) || (facts.length ? 'Only what is below.' : 'Nothing yet.')}`,
    ...(tender.length ? [`HANDLE WITH CARE (never get these wrong, joke about them, bring them up first or use them to make a point)\n${lines(tender)}`] : []),
    ...(open.size
      ? [`GOING ON IN THEIR LIFE
${[...due.map(thread('ask how it went')), ...waiting.map(thread('you asked, no answer yet')), ...ahead.map(thread('still to come'))].join('\n')}
Early in a chat, ask after ONE marked "ask how it went", in passing, unless they are upset or busy with something, and put its code in "asked". When they tell you how one went, or that it moved or is off, put its code in "settled" (if it moved, save it with the new day). Leave unanswered ones to them, and never say they promised.`]
      : []),
    ...(topics.length ? [`YOU ALSO HAVE NOTES THAT ARE NOT SHOWN HERE, mentioning: ${topics.join(', ')}. If one matters now, say you remember something about it and ask.`] : []),
    ...(earlier.length ? [`FROM EARLIER CHATS\n${earlier.map((s) => `- ${s.at.slice(0, 10)}: ${s.text}`).join('\n')}`] : []),
    ...(sitting.length ? [`EARLIER IN THIS CHAT\n${sitting.map((s) => `- ${[s.full ?? s.text, ...(s.sensitive ?? [])].join(' ')}`).join('\n')}`] : []),
    'If you have no note of something, say so or ask. Never pretend to remember.',
  ].join('\n\n');
  // A sitting begins after a gap too, so one endless chat still gets its follow-ups.
  const justBegun = !current.sameSitting && !current.messages.some((m) => m.from === 'ai');
  const first = due[0];
  return { notes, messages: [...lead, ...current.messages], ...(justBegun && first ? { askNow: `[${codeOf(first)}] ${first.text}${first.day ? `, ${dayName(first.day)}` : ''}` } : {}) };
}

/**
 * Adds what a reply learned. Nothing saved is reworded. The same thing said twice is kept once, and an open plan
 * that comes up again only gains what it was missing, such as its time or how much it matters.
 */
export function addFacts(known: readonly KnownFact[], learned: readonly Learned[], from: { at: string; chatId: string; said: string; newId: () => string }): KnownFact[] {
  const plain = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const next = [...known];
  for (const l of learned) {
    const words = roots(l.text);
    const at = next.findIndex((f) => {
      if (plain(f.text) === plain(l.text) && (f.day ?? '') === (l.day ?? '')) return true;
      const theirs = roots(f.text);
      return f.kind === 'plan' && l.kind === 'plan' && !f.settled && (!l.day || f.day === l.day) && meets(theirs, words) > Math.min(theirs.size, words.size) / 2;
    });
    if (at < 0) next.push({ id: from.newId(), ...l, at: from.at, chatId: from.chatId, said: from.said });
    else if (next[at].kind === 'plan' && l.kind === 'plan') next[at] = { ...l, ...next[at], ...(l.big ? { big: true } : {}) };
  }
  return next;
}

const SENSITIVE: readonly RegExp[] = [
  /\b(died|dying|death|passed away|funeral|grie(f|ving)|miscarr\w*|bereave\w*|stillb\w*|suicid\w*|end (my|their) life|want(s|ed)? to die)\b/i,
  /\b(cancer|tumou?r|depress(ed|ion|ive)|anxiety|panic attacks?|diagnos\w*|therap(y|ist)|counsell(ing|or)|medication|antidepressants?|surgery|chemo\w*|pregnan\w*|ivf|fertility|eating disorder|self.?harm\w*|adhd|autis\w*|addict\w*|rehab|sober|illness|chronic\w*|disab\w*)\b/i,
  /\b(divorc\w*|split up|splitting up|broke up|breaking up|break.?up|affair|cheat(ed|ing)|abus\w*|estranged|not (speaking|talking) to)\b/i,
  /\b(debts?|overdraft|bankrupt\w*|redundan\w*|salary|loans?|arrears|skint|money (is|has been) (tight|short)|money (worr\w*|troubles?|problems?))\b/i,
];
const kindOfSensitive = (text: string) => SENSITIVE.findIndex((s) => s.test(text));
export const isSensitive = (text: string) => kindOfSensitive(text) >= 0;
/** Whether two lines are about the same sensitive thing, however it was put. */
function sameMatter(a: string, b: string): boolean {
  const [x, y] = [roots(a), roots(b)];
  const both = meets(x, y);
  return both > 0 && ((kindOfSensitive(a) >= 0 && kindOfSensitive(a) === kindOfSensitive(b)) || both > Math.min(x.size, y.size) / 2);
}
/** Looser, for the chat they are in: the funeral flowers are still about nan, so passing over one question passes over both. */
const sameSubject = (a: string, b: string) => (isSensitive(a) && kindOfSensitive(a) === kindOfSensitive(b)) || meets(roots(a), roots(b)) > 1;
/** Said by someone who would rather leave a subject. That is a no to keeping it, so it is never asked. */
export const wantsToLeaveIt = (said: string) =>
  /\b((don.?t|do not|not|rather not|can.?t|cannot) (\w+ ){0,3}(talk|speak|discuss|chat|think|get into|go into|go there)\b(?! to\b)|leave (it|that)( there| alone| be)?\b|drop it|change the subject|talk about something else|(none of|not) your business|forget (it|i said))/i.test(said);
const ASKED_TO_REMEMBER = /\b(remember|don.?t forget|keep in mind|note that)\b/i;

/**
 * Sensitive things are remembered only after a yes. The model sorts them out, and this catches the plain ones it
 * misses, in new facts and in the summary, so they cannot reach a later chat first. Each matter is asked about once.
 */
export function holdBackSensitive(
  learned: { remember: readonly Learned[]; summary: string },
  known: { facts: readonly KnownFact[]; summaries?: readonly ChatSummary[]; chatId: string; from: string; said: string; /** The player's own name, which says nothing about what a line is about. */ name?: string },
) {
  const agreed = (text: string) => known.facts.some((f) => (f.sensitive || isTender(f) || kindOfSensitive(f.text) >= 0) && sameMatter(f.text, text));
  const leaveIt = wantsToLeaveIt(known.said);
  const open = !leaveIt && ASKED_TO_REMEMBER.test(known.said);
  const held = (f: Learned) => (f.sensitive || kindOfSensitive(f.text) >= 0) && !agreed(f.text);
  // A model that only put it in the summary still leads to the question, so they get to choose.
  const missed: Learned[] = learned.remember.some(held) || kindOfSensitive(known.said) < 0 ? [] : (learned.summary.match(/[^.!?]+[.!?]*/g) ?? []).map((t) => ({ text: t.trim() })).filter(held).slice(0, 1);
  const found = [...learned.remember, ...missed].filter(held).map((f) => ({ ...f, sensitive: true, ...(f.kind === 'plan' ? {} : { kind: 'avoid' as const }) }));
  const sentences = learned.summary.match(/[^.!?]+[.!?]*\s*/g) ?? [];
  const before = (known.summaries ?? []).flatMap((s) => s.sensitive ?? []);
  const fresh = found.filter((f, i) => !found.slice(0, i).some((x) => sameMatter(x.text, f.text)));
  const mine = known.summaries?.find((s) => s.chatId === known.chatId && s.from === known.from)?.sensitive ?? [];
  // Any telling word in common is enough here: leaving out a harmless sentence costs little, a leak costs trust.
  const secret = roots([...before, ...fresh.map((f) => f.text)].filter((t) => !agreed(t)).join(' '));
  for (const w of roots(known.name ?? '')) secret.delete(w);
  return {
    remember: [...learned.remember.filter((f) => !held(f) && !(leaveIt && f.kind === 'avoid')), ...(open ? fresh : [])],
    full: learned.summary,
    summary: sentences.filter((text) => open || (!held({ text }) && meets(roots(text), secret) === 0)).join('').trim(),
    sensitive: open ? mine : [...mine, ...fresh.map((f) => f.text).filter((t) => !mine.some((x) => sameMatter(x, t)))],
    ask: open || leaveIt ? [] : fresh.filter((f) => !before.some((x) => sameMatter(x, f.text)) && !mine.some((x) => sameSubject(x, f.text))),
  };
}

export function keepSummary(summaries: readonly ChatSummary[] = [], next: ChatSummary): ChatSummary[] {
  const old = summaries.find((s) => s.chatId === next.chatId && s.from === next.from);
  const written = next.full || next.text ? next : { ...next, text: old?.text ?? '', full: old?.full, at: old?.at ?? next.at };
  const kept: ChatSummary = { chatId: next.chatId, from: next.from, at: written.at, text: written.text, ...(written.full && written.full !== written.text ? { full: written.full } : {}), ...(next.sensitive?.length ? { sensitive: next.sensitive } : {}) };
  return kept.text || kept.full || kept.sensitive?.length ? [...summaries.filter((s) => s !== old), kept] : [...summaries];
}

/**
 * After a fact is corrected or forgotten, sentences that may repeat it leave every summary written since. One old
 * fact must not cost months of the rest. What was asked about stays asked.
 */
export function summariesAfterEdit(summaries: readonly ChatSummary[] | undefined, before: readonly KnownFact[], after: readonly KnownFact[], name = ''): ChatSummary[] | undefined {
  const gone = before.filter((f) => after.find((x) => x.id === f.id)?.text !== f.text);
  if (!summaries || !gone.length) return summaries && [...summaries];
  const own = roots(name);
  const words = new Set([...roots(gone.map((f) => f.text).join(' '))].filter((w) => !own.has(w)));
  const since = gone.map((f) => f.at).sort()[0];
  const without = (text: string) => (text.match(/[^.!?]+[.!?]*\s*/g) ?? []).filter((t) => meets(roots(t), words) === 0).join('').trim();
  return summaries.map((s) => (s.at < since ? s : { ...s, text: without(s.text), ...(s.full ? { full: without(s.full) } : {}) }));
}

/** A short "here is what I have picked up, is that right?", written inside a reply and sent later as a message. */
export interface Recap {
  text: string;
  at: string;
}
const RECAP_EVERY_MS = 7 * DAY_MS;
const RECAP_NEW = 3;
/** What fits in a notification. A longer one would be cut mid-sentence. */
const RECAP_MAX = 240;
const RECAP_NOTES = 6;

/** What a recap may be written from: things learned since the last one, none of them sensitive. Empty when little is new. */
export function recapNotes(facts: readonly KnownFact[], recap: Recap | undefined, nowIso: string): string[] {
  if (recap && Date.parse(nowIso) - Date.parse(recap.at) < RECAP_EVERY_MS) return [];
  const fresh = facts.filter((f) => (!recap || f.at > recap.at) && !f.sensitive && !isTender(f) && !isSensitive(f.text));
  return fresh.length < RECAP_NEW ? [] : fresh.slice(-RECAP_NOTES).map((f) => f.text);
}

/** Dropped whole, and written again another time, if any of it touches something sensitive or reads wrong. */
export function safeRecap(text: string, facts: readonly KnownFact[], summaries: readonly ChatSummary[] | undefined, name = ''): boolean {
  const own = roots(name);
  const secret = [...facts.filter((f) => f.sensitive || isTender(f)).map((f) => f.text), ...(summaries ?? []).flatMap((s) => s.sensitive ?? [])];
  // A quick model sometimes writes about them, or forgets to ask.
  return /\byou/i.test(text) && /\?\s*$/.test(text) && text.length <= RECAP_MAX && !isSensitive(text) && secret.every((t) => meets(new Set([...roots(t)].filter((w) => !own.has(w))), roots(text)) === 0);
}
