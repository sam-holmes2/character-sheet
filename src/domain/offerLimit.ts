/**
 * CS-164: how often chat offers to put something on the sheet. A first tester found it offering on nearly every turn, and
 * quick models do so whatever the prompt says, so the limit is here. It never holds back what someone plainly asks for,
 * nor something with a day or time they would be sorry to miss.
 */
import { alike, asksToEdit, describeOffer, dropPassedOver, naming, newRow, onlyAdds, saysYes } from './chatChanges';
import type { SheetOperation, SheetV2 } from './types';

/** What the chat has said so far, oldest first. */
export type Said = readonly { text: string; offered?: readonly SheetOperation[] }[];
const QUIET_FOR = 4;

const OFFERS = /\b(shall|should|can|could|may) (i|we)\b|\b(want|like|happy for) me to\b|\b(do|would) you (want|like) (it|that|this|them)\b|\bi (can|could) (still |also |always )?(?=add|put|pop|save|pin|log|track|create|set)/i;
const ON_SHEET = /\b(add|put|pop|save|note|tick|mark|log|record|track|create|set (it|that|this|one)? ?up|make|keep|pin|include|turn)\b|\bon (your|the) (sheet|list)\b/i;
/** "Shall I add that to your needs?" */
export const offersToAdd = (sentence: string): boolean => OFFERS.test(sentence) && ON_SHEET.test(sentence);

export const sentences = (text: string): string[] => (text.match(/[^.!?\n]+[.!?]*/g) ?? []).map((s) => s.trim()).filter((s) => /\w/.test(s));

/** Words for the sheet or for changing it. With the model also hearing a request, that is one. */
const ABOUT_IT = /\b(add?|put|stick|chuck|bung|pop|shove|save|track|pin|remind|remember|record|log|sheet|quests?|skil+s?|al+(y|ies)|get rid|enem(y|ies)|minions?|achievements?|rename|swap|remove|delete|tick|(as|into) an? \w+)\b/i;
const CHANGED = /\b(instead|rather|make (it|that)|call (it|that)|change (it|that)|not an? \w+)\b/i;
const NOTE_ONLY = /\b(just|only)\b[^.!?]{0,20}\bnotes?\b|\b(keep|save|leave|have|add|put|make) (it|that|this|them) (just |only )?(as|in|to) (a |your |my |the )?notes?\b|\bnote (it|that|this)( down)? instead\b/i;
const NOT_NOW = /^\W*((no|nah|nope|not (now|really|yet|today)|maybe later|leave it( there| out)?|no need|i['’]?m (good|ok|fine))\b[\s,.!]*)+(thanks|thank you|ta|cheers)?[\s.!]*$/i;
const WHEN = /\b(mon|tues?|wednes|thurs?|fri|satur|sun)(day)?\b|\b(tomorrow|tonight|today|next (week|month)|deadline|due|appointment|interview|exam)\b|\bat \d|\d ?(am|pm)\b|\b\d{1,2}(st|nd|rd|th)\b|\b\d{1,2}:\d{2}\b/i;

/** The part of a card they would see, so the same one is known again whatever its ids. */
const face = (op: SheetOperation) => JSON.stringify(op, (k, v) => (/^id$|Id$|Key$|^pinned$/.test(k) ? undefined : v)).toLowerCase();

/** Something chat has offered to add, kept between chats so it is offered once and then left alone. */
export interface OfferedOnce { type: SheetOperation['type']; name: string; chatId: string }
const MOST_KEPT = 80;
/** One with a day or time is about that day, so it says nothing about the next one. */
const dated = (op: SheetOperation) => op.type === 'addQuest' && !!(op.quest.dueDate || op.quest.dueTime);
const isOne = (op: SheetOperation, known: OfferedOnce) => known.type === op.type && alike(known.name, newRow(op)?.name ?? '');

/** What has been offered so far, with these added. The very same list when there is nothing new. */
export function rememberOffers(known: readonly OfferedOnce[], offers: readonly SheetOperation[], chatId: string): readonly OfferedOnce[] {
  const fresh = offers.flatMap((op) => {
    const name = newRow(op)?.name;
    return name && !dated(op) && !known.some((k) => isOne(op, k)) ? [{ type: op.type, name, chatId }] : [];
  });
  return fresh.length ? [...known, ...fresh].slice(-MOST_KEPT) : known;
}

/** Without what another chat already offered and they left. A Quest they did take can come round again. */
function notOfferedBefore(offers: SheetOperation[], known: readonly OfferedOnce[], sheet: SheetV2): SheetOperation[] {
  const left = known.filter((k) => k.type !== 'addQuest' || !sheet.quests.some((q) => alike(q.title, k.name)));
  const again = offers.filter((op) => !dated(op) && left.some((k) => isOne(op, k)));
  const gone = new Set(again.map((op) => newRow(op)!.id));
  // What hung on it goes with it.
  return offers.filter((op) => !again.includes(op) && !('id' in op && typeof op.id === 'string' && gone.has(op.id)) && !(op.type === 'upsertMinion' && gone.has(op.enemyId)));
}

/** Changes to how the sheet looks or scores something. Nobody wants these suggested, so they are for when someone asks, or names the thing. */
const ONLY_WHEN_ASKED = new Set<SheetOperation['type']>(['updateHeaderConfig', 'wearTitle', 'setFeaturedAchievement', 'equipHeaderScene', 'togglePin', 'togglePinAlly', 'restoreQuest', 'setScores', 'hitEnemy', 'reorderInventoryItem']);

export interface Offering {
  offers: SheetOperation[];
  /** They asked for it, said yes to it, or changed what was offered. */
  asked: boolean;
  /** "Just keep it as a note", said of this. Empty when they did not say so. */
  noteOnly: string;
  /** Any question about adding something goes too, because no card stands behind it. */
  dropQuestion: boolean;
}

export function limitOffers(offers: SheetOperation[], chat: {
  said: string; replies: Said; sheet: SheetV2; earlier: readonly SheetOperation[];
  /** Offered in other chats. */ before?: readonly OfferedOnce[];
  /** A plain "add this", whatever the model made of it. */ outright: boolean;
  /** The model heard a request. */ heard: boolean;
  /** Setting the sheet up together, when offers are the point. */ interviewing: boolean;
}): Offering {
  const { said, replies, sheet, outright } = chat;
  const last = replies[replies.length - 1];
  const card = last?.offered ?? [];
  const wasOffered = card.length > 0 || (!!last && sentences(last.text).some(offersToAdd));
  if (wasOffered && (NOTE_ONLY.test(said) || (NOT_NOW.test(said) && !outright))) {
    const name = NOTE_ONLY.test(said) ? card.map((op) => describeOffer(op, card, sheet)).filter(Boolean).map((l) => l!.replace(/^[^:]+: /, '')).join(', ') : '';
    return { offers: [], asked: NOTE_ONLY.test(said), noteOnly: name, dropQuestion: true };
  }
  const changed = wasOffered && CHANGED.test(said);
  const asked = outright || changed || (chat.heard && (ABOUT_IT.test(said) || asksToEdit(said))) || (wasOffered && saysYes(said));
  if (asked) {
    // Asked to change it, so the very same card is no answer.
    const same = new Set(changed ? card.map(face) : []);
    // Nor is a card still waiting from before, when they have moved on to ask for something else.
    const pointing = changed || /\b(it|that|this|them|those|these|both|all)\b/i.test(said);
    const wanted = pointing ? offers : dropPassedOver(offers, chat.earlier, said, true);
    return { offers: wanted.filter((op) => !same.has(face(op))), asked, noteOnly: '', dropQuestion: false };
  }
  const wanted = offers.filter((op) => !ONLY_WHEN_ASKED.has(op.type) || offers.some((x) => 'id' in op && newRow(x)?.id === op.id) || naming(said, [describeOffer(op, offers, sheet) ?? '']));
  const passed = dropPassedOver(wanted, chat.earlier, said);
  const left = chat.interviewing ? passed : notOfferedBefore(passed, chat.before ?? [], sheet);
  const lately = replies.slice(-QUIET_FOR).some((m) => (m.offered?.length ?? 0) > 0 || sentences(m.text).some(offersToAdd));
  const missed = WHEN.test(said) && left.some((op) => op.type === 'addQuest' && !!(op.quest.dueDate || op.quest.dueTime || op.quest.daysOfWeek?.length || op.quest.recurrence));
  const quiet = lately && !chat.interviewing && !missed && onlyAdds(left, sheet);
  return { offers: quiet ? [] : left, asked, noteOnly: '', dropQuestion: quiet || (offers.length > 0 && !left.length) };
}

/** The first of these it has not just said, so the app's own words do not wear thin. */
export const freshLine = (lines: readonly string[], replies: Said): string => lines.find((l) => !replies.slice(-6).some((m) => m.text.includes(l))) ?? lines[replies.length % lines.length];
