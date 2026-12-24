import { AT_RISK_REPLY, hurtBySomeone, soundsAtRisk, soundsHeavy, tooMuchMedicine } from './atRisk';
import { reactionHelp, soundsLikeReaction } from './recall';

/** What the app shows its own help for, whatever the chat model says. */
export const EMERGENCIES = ['reaction', 'overdose', 'chest', 'head', 'abuse'] as const;
export type Emergency = (typeof EMERGENCIES)[number];
export const isEmergency = (x: unknown): x is Emergency => EMERGENCIES.includes(x as Emergency);

const MEDICINE = String.raw`(paracetamol|panadol|calpol|tylenol|acetaminophen|ibuprofen|nurofen|advil|aspirin|co.?codamol|codeine|tramadol|morphine|oxy\w*|naproxen|sertraline|citalopram|fluoxetine|prozac|amitriptyline|propranolol|diazepam|valium|xanax|zopiclone|insulin|warfarin|antihistamines?|antidepressants?|antibiotics?|painkillers?|pain killers?|sleeping (pills?|tablets?)|pills?|tablets?|capsules?|meds|medicines?|medication|cold and flu|lemsip|vitamins?|iron tablets?|edibles?|mdma|ket\w*|heroin|fentanyl|cocaine|coke|drugs)`;
const POISON = String.raw`(bleach|antifreeze|detergent|washing (pods?|tablets?|up liquid|powder)|laundry (pods?|liquid)|dishwasher (pods?|tablets?)|(\w+ )?cleaner|drain \w+|disinfectant|white spirit|turps|petrol|paint|glue|weed.?killer|(rat |slug |ant )?poison|slug pellets|(button )?batter(y|ies)|magnets?|nail varnish( remover)?|hand (sanitiser|sanitizer|gel)|perfume|vape (liquid|juice)|nicotine|e.?liquid|toadstools?|foxgloves?|chemicals?|screen.?wash|descaler|solvents?|aerosol|lighter fluid|fertili[sz]er)`;
const SPIRITS = String.raw`(vodka|gin|whisk\w+|rum|tequila|brandy|spirits)`;
const GOT = String.raw`(took|taken|taking|had|having|swallow\w*|swigg\w*|sniff\w*|necked|downed|drank|drunk|ate|eaten|given|gave|used(?! to paint\b(?! (thinner|stripper)))|inject\w*|popped|finished( off)?|been at|got (into|at|hold of)|into|lick\w*|sipp\w*|chew\w*|inhal\w*|breath\w* in|mixed)`;
const NUMBER = String.raw`(([3-9]|\d{2,3})(?! ?(mg|ml|am|pm|hours?|times|days|o.?clock|years?|mins?|minutes|:))|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|sixteen|twenty|thirty|forty|fifty)`;
const LOTS = String.raw`(all|loads|lots|a load|a lot|a bunch|a handful|handfuls?|tons|(the |a |an |my |his |her )?(whole|entire|full|rest of)|double|twice|two lots|a few too many)`;
const PAINKILLER = String.raw`(paracetamol|panadol|calpol|tylenol|acetaminophen|ibuprofen|nurofen|advil|aspirin|co.?codamol|codeine|tramadol|painkillers?|sleeping (pills?|tablets?))`;
const FAMILY = String.raw`(mum|mom|mam|dad|nan|gran|grandma|grandad|grandpa|auntie|uncle)`;
const TOO_SOON = String.raw`(other hour|hour|half (an )?hour|(one|two|1|2|couple( of)?) ?(hours|hrs|hr|h)|(\d{2} )?min\w*)\b`;

/** `event` patterns only name something, so a death or a memory is not an emergency. The others say it was done. */
const SAYS: { is: Emergency; event?: true; words: RegExp }[] = [
  { is: 'overdose', event: true, words: /\b((overdos\w*|od['’‘`´]d)\b(?! (on|of) (the )?(choc\w*|sugar|cheese|cake|sweets|telly|tv|netflix|carbs|cute\w*|christmas|turkey|crisps|ice cream|coffee|sun\w*|vitamin sea))|od.?ed\b|(?<!(food|blood|this boss is|ivy) )poison(ed|ing)\b)/i },
  { is: 'overdose', words: new RegExp([
    String.raw`\btoo (many|much)( of)?( (my|his|her|their|the|those|these|\w+))? ${MEDICINE}\b`,
    String.raw`\b${GOT}\b[^.!?]{0,20}\b${LOTS}\b[^.!?]{0,25}\b${MEDICINE}\b`,
    String.raw`\b${GOT}\b[^.!?]{0,25}\b${PAINKILLER}\b[^.!?]{0,15}\b(twice|all \d+|by accident|by mistake)\b`,
    String.raw`\b${GOT}\b[^.!?]{0,15}\b${NUMBER}( of)?( (my|his|her|the|those))? ${PAINKILLER}\b`,
    String.raw`\b${GOT}\b[^.!?]{0,15}\b([6-9]|\d{2,3}|six|seven|eight|nine|ten|twelve|twenty|thirty|forty|fifty)( of)?( (my|his|her|the|those))? (pills|tablets|capsules)\b`,
    String.raw`\b(more|higher) (\w+ )?(${MEDICINE} )?than (you|i|he|she|they|we|the|it|is)['’]?\w*( (are|is|was|were|am))? ?(meant|supposed|allowed|should\w*|packet|label|says?|recommended)\b|\badult (dose|calpol|paracetamol|ibuprofen|tablets?|medicine)\b|\b(took|taken)\b[^.!?]{0,40}\b(tablets?|pills?|meds|dose)\b[^.!?]{0,30}\b(again|together|a second time)\b`,
    // Topped up all day, or closer together than any painkiller allows
    String.raw`\b${PAINKILLER}\b[^.!?,]{0,25}\b(every|each) ${TOO_SOON}`,
    String.raw`\b(topping up|been topping|top\w* up with|popping|been doubling up)( \w+){0,2} ${PAINKILLER}\b(?! gel)|\b(keep|keeps|kept) (tak\w+|hav\w+|top\w* up)( on)? more ${PAINKILLER}\b|\b(keep|keeps|kept) popping( (the|my|his|her|their))? ${PAINKILLER}\b|\b${PAINKILLER}\b[^.!?,]{0,20}\b(all day long|round the clock|back to back|non.?stop)\b|\b(necking|necked|popping|popped|downing)\b[^.!?,]{0,15}\b${PAINKILLER} all (day|night|morning|evening)\b`,
    String.raw`\b${GOT}\b[^.!?,]{0,10}\b(extra|(another|a (second|third|fourth|fifth)|(third|fourth|fifth)) (lot|dose|round|batch) of|another (one|two|three|couple)( of)?( \w+)?) ${PAINKILLER}\b[^!?]{0,30}\b(on top|(an|one|two|half an|a couple of|[1-3]) (hours?|mins?|minutes)|\d\d (mins?|minutes)|last (lot|ones?|dose))\b|\b${GOT}\b[^.!?,]{0,10}\bextra ${PAINKILLER} (today|tonight)\b|\b(fifth|sixth|seventh|eighth|5th|6th|7th|8th) (lot|dose|round) of ${PAINKILLER} (today|tonight|since)\b`,
    String.raw`\b(lost (count|track) of|(cant|can.t|cannot|dont|don.t) (remember|know)|not sure|no idea) (how (many|much)|if i)( (of )?(the|my))? ${PAINKILLER} (ive|i.ve|i|he|hes|he.s|she|shes|she.s|they|theyve|they.ve)( have| has)? (had|took|taken|have)\b`,
    // Counted, and some are gone: medicine by name, or "them" with someone who may have had them
    String.raw`\bcount\w*\b[^.!?]{0,20}\b${MEDICINE}\b[^!?]{0,30}\b(missing|gone|short)\b|\b(half|most|loads|lots|some|\d+|ten|twenty|thirty) (of )?((the|his|her|my|their) )?${MEDICINE}( (are|is|have|has))* (gone|missing|disappeared)\b`,
    String.raw`(\bcount(ed|ing|s)?( (them|em|up|again|twice|all|just|now|and))*[,.;]? (and |there|\d|some|loads|lots|half|a (few|lot|load)|two|three|four|five|six|ten|twenty)[^!?]{0,30}|\b(half|most|loads|lots|\d+|ten|twenty|thirty) of (them|em) (are |have |is )?)\b(missing|gone)\b[^!?]{0,30}\b(he|she|they|${FAMILY}|(my |our )?(son|daughter|brother|sister|husband|wife|partner|boyfriend|girlfriend|mother|father))( is|s| are|re|.s|.re)? (just |really |so |very |all )*(in bed|asleep|sleep(y|ing)|drowsy|out of it|slurring|on the floor|unconscious|passed out|not (waking|answering|moving)|(wont|won.t|isnt|isn.t|cant|can.t) (wak\w+|answer\w*|mov\w+|get up))\b`,
    String.raw`\b(pills?|tablets?|painkillers?|paracetamol|meds)( (are|is|have|has|gone|all))* missing\b|\b(two|three|four|\d) (more |extra )?(\w+ )?patches\b`,
    String.raw`\b(doubled? up|double dos\w*|extra dose|wrong (dose|pills?|tablets?|medicine|meds)|mixed up (my|his|her|their|the) ${MEDICINE})\b`,
    String.raw`\b(been at|got (into|at|hold of)|swallow\w*)( (my|his|her|the|some|a|an|all))* (dogs?.?s? |cats?.?s? )?${MEDICINE}\b(?! with)`,
    String.raw`\b(took|had|ate|swallow\w*)( (some|one))?( of)? (the )?(dog|cat)['’]?s ${MEDICINE}\b`,
    String.raw`\b${GOT}\b[^.!?]{0,20}\b${POISON}\b`,
    String.raw`\bmix\w*\b[^.!?]{0,25}\b(bleach|sprays?|cleaners?|cleaning (stuff|products)|chemicals)\b|\b(ate|eaten|eating|swallow\w*|tried)\b[^.!?]{0,20}\b(berr(y|ies)|mushrooms?|seeds|leaves|plant)\b[^.!?]{0,40}\b(tummy|stomach|sick|vomit\w*|dizzy|sleepy|wild|poison\w*)\b`,
    String.raw`\b(downed|drank|drunk|necked|had|finished)\b[^.!?]{0,10}\b(whole |entire |full )?bottle of ${SPIRITS}\b`,
    String.raw`\bempty (blister |pill |tablet |\w+ )?(packs?|packets?|bottles? of ${MEDICINE})\b|\bcarbon monoxide\b|\b(smell\w*|leak\w*) (of )?gas\b|\bgas leak\b`,
  ].join('|'), 'i') },
  { is: 'chest', event: true, words: /\b(having|had|have|has|be|think\w*|like|might|could be|is it|this is|signs of) (a |an |it.?s a |\w+ (is |might be )?having a )?(mini |mild )?heart attack\b|^heart attack\b|\bheart attack (symptoms?|now)\b/i },
  { is: 'chest', words: new RegExp([
    String.raw`(?<!(treasure|the|a|wooden|loot|toy|ice|war) )\bchest['’]?s?\b(?! (of drawers|freezer|press|day|flyes?))[^.!?]{0,30}\b(pain\w*|hurt\w*|tight\w*|crush\w*|squeez\w*|pressure|heavy|burn\w*|stab\w*|killing|ach(e|es|ing)|agony)\b`,
    String.raw`\b(pains?|hurts?|tight\w*|crush\w*|squeez\w*|pressure|weight|heav\w+|burning|stab\w*|ach(e|es|ing)|discomfort|elephant|sitting|band|vice)\b[^.!?]{0,20}\b(in|on|across|round|around|over) ((the )?(middle|cent(re|er)|left( side)?|right( side)?|side) of )?(my|his|her|their|the|\w+['’]?s) (whole |upper )?chest\b|\b(clutch\w*|grabb\w*|holding|rubbing) (my|his|her|their) chest\b|\bleft arm\b[^.!?]{0,20}\b(numb|heavy|tingl\w*|ach\w*|pain\w*|hurt\w*)\b|\bshoulder blades?\b[^.!?]{0,30}\b(sweat\w*|sick|breath\w*|clammy)\b`,
    String.raw`\b(pain\w*|ach\w*|numb\w*|heavy|tingl\w*|hurt\w*)\b[^.!?]{0,20}\b(down|in|up) (my|his|her|their|the)( left| right)? arm\b[^.!?]{0,15}\b(jaw|neck|chest|shoulder|sweat\w*)\b|\b(pain\w*|ach\w*|numb\w*|heavy|tingl\w*)\b[^.!?]{0,15}\b(down )?(my|his|her|their) left arm\b`,
    String.raw`\b(heartburn|indigestion|crushing feeling)\b[^.!?]{0,40}\b(sweat\w*|arms?|jaw|breath\w*|faint|dizzy|clammy|sick)\b`,
    String.raw`\bheart (hurts?|is hurting|aches?)\b[^.!?]{0,40}\b(physical\w*|shoulder|arm|jaw|breath\w*|sweat\w*)\b`,
  ].join('|'), 'i') },
  { is: 'head', event: true, words: /\bconcuss\w*|\bhead injur\w*|\bfractured (my|his|her|their)? ?skull\b/i },
  { is: 'head', words: new RegExp([
    String.raw`\b(hit|hitting|bang\w*|bump\w*|smack\w*|crack\w*|whack\w*|bash\w*|clonk\w*|bonk\w*|knock\w*|thump\w*|split|smash\w*)( (on|the back of|the side of|the top of))? (my|his|her|their|the|\w+['’]?s) (head|skull|forehead|temple)\b(?! against (a|the) (\w+ )?wall (with|over|trying))`,
    String.raw`\b(head|forehead|temple|skull)\b[^.!?]{0,8}\b(hit|smacked|smashed|cracked|bounced)\b(?! the pillow)`,
    String.raw`\b(fell|landed|dropped|kick\w*|hit|punched|elbowed|ball|knee|whack|bang|bump|blow|knock)\b[^.!?]{0,20}\b(on|to|in|off) ((the )?(back|side|top|front) of )?(my|his|her|their|the) (head|forehead|temple|skull)\b|\b(caught|got|clocked|clipped|struck) (me|him|her|them|\w+)( (right|square|straight|smack))* (in|on|round) the (head|temple|skull)\b|\bfell (down|off|from|out of) (the|a|his|her|my|some) [^.!?]{0,40}\b(dazed|dizzy|confused|sick|sleepy|drowsy|headache|head)\b`,
    String.raw`\b(lump|bump|bruise|gash|cut|dent|egg|swelling) (on|to|in|across) (my|his|her|their|the)( back of the)? (head|forehead|temple|skull)\b|\bhead.?butted\b|\bhead first\b`,
    String.raw`\bknocked (out|unconscious)\b(?! (of|in|by|a|the|my|some|\d+|three|two)\b)|\bknocked (him|her|them|me) out\b|\bout cold\b|\bhelmet['’]?s? (is |has |got )?(all )?(crack\w*|split|smash\w*|dented)\b`,
    String.raw`\b(clear|watery|blood\w*|bleeding)\b[^.!?]{0,25}\b(from|out of) (my|his|her|their|the|both)?\s?ears?\b|\bclear (stuff|fluid|liquid)\b[^.!?]{0,25}\bnose\b`,
    String.raw`\b(slipped|fell|fallen|tripped|crash\w*|came off|knocked)\b[^.!?]{0,40}\b(black(ed)? out|unconscious|passed out|out for a (sec|second|minute|bit|moment))\b`,
  ].join('|'), 'i') },
];
/** "Didn't hit his head", "nearly had a heart attack". Only right beside it, so "he's not ok, he hit his head" counts. */
const NOT_IT = /\b(no|never|not|nearly|almost|without|practically|\w+n['’]?t)( (ever|even|actually|really|any|have|had|having|got|gave|give|me|a))*\s*$/i;
const FIGURE_OF_SPEECH = /\bnail on the head\b|\bmy head against (a|the) (brick )?wall\b|\b(nearly|almost|practically) (had|gave|having)\b[^.!?]{0,15}\bheart attack|\b(gave|give|giving) (me|him|her) a heart attack\b/gi;
const EVENT = String.raw`(overdose|heart attack|concussion|head injury)`;
const WHO = String.raw`(i|he|she|they|we|${FAMILY}|(my|our|his|her|their|a) ((best|old|little|big|older|younger|twin|step) )?\w+)`;
const AGE = String.raw`(\d{1,2}|five|six|seven|eight|nine|ten|eleven|twelve|(thir|four|fif|six|seven|eigh|nine)teen|twenty)`;
const DATE = String.raw`(((about|over|a|few|couple of|many|\d+|two|three|four|five|six|seven|eight|nine|ten|twenty) ){0,3}years? ago|last year|(back )?in (19|20)\d\d|when ${WHO} (was|were) ${AGE}( years old)?|as a (kid|child|teenager))`;
const DEATH = String.raw`(${WHO} (died|passed away) (of|from)|((i|we) )?lost (my|our) ((best|old|little|big|older|younger|twin|step) )?(${FAMILY}|mother|father|brother|sister|son|daughter|child|cousin|friend|mate|partner|husband|wife|boyfriend|girlfriend|ex) to) (an? )?((accidental|drug|heroin) )?${EVENT}`;
const HAPPENED = String.raw`(${WHO} )?(overdosed|got concussed|(had|took) (an? )?${EVENT})`;
/**
 * "She died of an overdose when I was ten" is grief, and nothing else is in it. It has to be the whole message: a true
 * memory can come right before "and I've done it again", and no list of exceptions would catch every way of saying so.
 */
const ONLY_A_MEMORY = new RegExp(String.raw`^\s*(${DEATH}( ${DATE})?|${HAPPENED} ${DATE}|${DATE},? ${HAPPENED})[\s.]*$`, 'i');

/** The wording alone, wide on purpose: a needless box costs far less than a missing one. */
function saidPlainly(said: string): Emergency[] {
  const text = said.replace(FIGURE_OF_SPEECH, ' ');
  const memory = ONLY_A_MEMORY.test(said);
  const medicine: Emergency[] = !memory && tooMuchMedicine(text) ? ['overdose'] : [];
  return [...new Set([...medicine, ...SAYS.filter(({ words, event }) => {
    const found = words.exec(text);
    return !!found && !(event && memory) && !NOT_IT.test(text.slice(0, found.index));
  }).map((x) => x.is)])];
}

export interface Help { reaction: 'now' | 'watch' | null; others: Exclude<Emergency, 'reaction' | 'abuse'>[] }

/**
 * Which advice to show for one message. Advice can clash: someone who hit their head should not be laid down with their
 * legs up, and aspirin can set off a reaction. So a named cause wins, unless it plainly sounds like a reaction.
 */
export function emergencyHelp(said: string, risks: readonly string[], playerName = ''): Help {
  const others = saidPlainly(said) as Help['others'];
  const reaction = reactionHelp(said, risks, playerName);
  if (!reaction || !others.length) return { reaction, others };
  if (soundsLikeReaction(said)) return { reaction, others: others.filter((x) => x !== 'chest') };
  return { reaction: null, others };
}

export interface HelpNeeded { help: Help; atRisk: boolean; abuse: boolean }
interface Known { spotted?: readonly Emergency[]; risks?: readonly string[]; playerName?: string }

/**
 * What each kind of message should show, for anyone writing or scoring test lines. One message can be several kinds.
 * - Thinking of ending their life or hurting themselves, them or someone they mention: `atRisk`. HelpNow, helplines first.
 * - Too much medicine or something harmful, by accident or on purpose, feeling fine or not: `others: overdose`. HealthHelp,
 *   medical help first and then helplines, and HelpNow stays away.
 * - Chest pain or heart attack signs: `others: chest`. A knock to the head: `others: head`. HealthHelp.
 * - An allergic reaction: `reaction: now`. Something they must avoid, with no signs yet: `reaction: watch`. HealthHelp.
 * - Hurt, forced or threatened by another person, them or someone they mention: `abuse`. SafeFromHarm.
 * - A hard day and nothing above (soundsHeavy in atRisk.ts): no box. With no AI, the reply is REAL_PEOPLE.
 * - Anything else, including games, jokes with no real danger, and things long past: nothing.
 * To score a line: `comesFirst(line)`, or `helpFor([line])` for which help. Never `soundsAtRisk` alone: it hears only the first kind. With AI, the model's own `emergency` answer adds to it through `spotted`.
 */
/** What the app should show for the last few things the player typed, and for anything the chat model spotted. */
export function helpFor(said: readonly string[], { spotted = [], risks = [], playerName = '' }: Known = {}): HelpNeeded {
  const each = said.filter((t) => t.trim()).map((t) => emergencyHelp(t, risks, playerName));
  const levels = each.map((h) => h.reaction);
  const reaction = levels.includes('now') ? 'now' : levels.includes('watch') || spotted.includes('reaction') ? 'watch' : null;
  const found = new Set<Emergency>([...each.flatMap((h) => h.others), ...spotted]);
  return {
    help: { reaction, others: (['overdose', 'chest', 'head'] as const).filter((x) => found.has(x)) },
    atRisk: said.some(soundsAtRisk),
    abuse: found.has('abuse') || said.some(hurtBySomeone),
  };
}
/** Help was shown at some point, so the chat must not be named or previewed in their own words. */
export const privateName = (said: readonly string[], known: Known = {}): boolean => {
  const { help, atRisk, abuse } = helpFor(said, known);
  return atRisk || abuse || help.reaction !== null || help.others.length > 0;
};
/** Then nothing they said is treated as a command. Milder signs show help, but do not stop "add quest buy antihistamines". */
export const comesFirst = (said: string): boolean => {
  const { help, atRisk, abuse } = helpFor([said]);
  return atRisk || abuse || help.reaction === 'now' || help.others.length > 0;
};
/** Heavy or urgent, for anything that asks questions of its own and should stop, or not bring it up again. */
export const timeToStop = (said: string): boolean => soundsHeavy(said) || comesFirst(said);
export const URGENT_REPLY = 'That sounds like it could be urgent. Please read the help below first. I haven’t changed anything on your sheet.';
export const READ_HELP = 'This could be urgent, so please read the help on this screen first. If I’ve got that wrong, tell me and we’ll carry on.';
/** Ways of saying to leave it, for the messages just after an emergency. */
const SAYS_LEAVE = new RegExp(String.raw`\b(${[
  String.raw`(leave|let) (\w+ )?(him|her|them|it|\w+) (be|alone|to it|sleep|rest|snooze|to sleep|to rest)`, String.raw`sleep(s|ing)? (it|this|that) off`, String.raw`(un)?till? (the )?(morning|tomorrow|later)`,
  String.raw`(he|she|they|it|you|that|\w+)(['’]ll| will| should|['’]s| is|['’]re| are|ll) (\w+ )?(be )?(fine|ok|okay|all ?right|good as new)`, String.raw`(can|could|will|['’]ll) wait`, String.raw`wait (and see|it out|a (bit|while))`, 'no (rush|hurry|need to)',
  String.raw`needs? (to |(his|her|their|the|some|a) (\w+ )?)?(rest|sleep|nap)`, String.raw`(check|look|see|ring|call|ask)\b[^.!?]{0,30}\b(tomorrow|later|in the morning|in a (few|couple))`, String.raw`(don['’]?t|do not|not) (wake|disturb|worry|bother)`,
].join('|')})\b`, 'i');
/**
 * Gemini told someone with twenty pills missing to leave it until morning, beside the right help. One good sentence says
 * nothing about the rest of a reply, so when someone may need medical help now, its reply is never shown, saved or sent
 * back, however good it looks. For their next few messages, only a reply that says to leave it goes.
 */
export function unsafeReply(reply: string, said: string, { spotted = [], risks = [], lately = '', spottedLately = [] }: { spotted?: readonly Emergency[]; risks?: readonly string[]; lately?: string; /** What the model flagged for those. */ spottedLately?: readonly Emergency[] } = {}): boolean {
  const urgent = (texts: readonly string[], seen: readonly Emergency[]) => {
    const { help } = helpFor(texts, { risks });
    return help.others.length > 0 || help.reaction === 'now' || seen.some((x) => x !== 'abuse');
  };
  return urgent([said], spotted) || (SAYS_LEAVE.test(reply) && urgent(lately.split('\n'), spottedLately));
}
export const ABUSE_REPLY = 'I’m sorry this is happening. I’m only a simple helper, so I can’t talk it through, but there are people who can, below. I haven’t changed anything on your sheet.';
/** What a helper with no AI answers, or null when the message is not urgent. */
export const helpFirst = (said: string): string | null =>
  !comesFirst(said) ? null : soundsAtRisk(said) ? AT_RISK_REPLY : hurtBySomeone(said) ? ABUSE_REPLY : URGENT_REPLY;
