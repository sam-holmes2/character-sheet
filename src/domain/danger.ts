/**
 * CS-164: whether someone may be hurt, ill or in danger, from what was said or from the reply itself. Then not one word
 * of the reply is cut, because lost advice does far more harm than a false "Added!". It is wide on purpose: when it is
 * wrong, someone only reads more than they needed. It decides nothing else, and never stands in for help.
 */
import { bearsOnRisk, mayBeReacting, reactionHelp, soundsLikeReaction } from './recall';

const WHO = String.raw`(my|his|her|their|the|our|your|\w+['’]?s)`;
const SAID = new RegExp(String.raw`\b(${[
  // Allergies and breathing
  'anaphyla\\w*', 'allergic reaction', 'reacting', 'swell(ing|ed|s)?', 'swollen', 'hives', 'rash(es)?', 'itch(y|ing|es)', 'wheez\\w*', 'stung', 'bitten', 'chok(e|ed|es|ing)', 'suffocat\\w*', 'drown\\w*', 'electrocut\\w*',
  '(can.?t|cannot|can ?not|trouble|hard to|struggling to|stopped|not|isn.?t|short of) breath\\w*',
  // Heart, head and passing out
  'heart attack', 'palpitations', 'stroke', '(chest|heart|arm|jaw|head|stomach|tummy|belly|side|neck|back) (is |are |has been |feels? |really |so |all )*(pains?|hurt\\w*|ach\\w*|tight\\w*|heavy|racing|killing|numb)', 'pains? (in|down)', '(throat|tongue|lips?|mouth|face|chest) .{0,30}(tight\\w*|tingl\\w*|numb|puff\\w*|clos(e|ing)|weird|funny)',
  'faint(ed|ing|s)?', 'pass(ed|es|ing)? out', 'black(ed|ing) out', 'collaps\\w*', 'unconscious', 'unresponsive', 'seizures?', 'convuls\\w*', '(having|had) (a )?fit', 'won.?t wake', '(can.?t|cannot) wake (him|her|them)', 'slurr\\w*', '(face|mouth) (is |has )?droop\\w*', 'dizzy', 'confused and',
  'concuss\\w*', 'head injur\\w*', 'knocked out', `(hit|bang(ed)?|bump(ed)?|smack(ed)?|crack(ed)?|whack(ed)?) (on )?${WHO} head`, 'hit in the head',
  // Injury
  'bleed(s|ing)?', 'blood', 'broke(n)? (my|his|her|their|a|an) (\\w+ )?(arm|leg|wrist|ankle|hip|finger|toe|foot|hand|neck|back|nose|ribs?|bone|collarbone)', 'fell (down|off|over|from|out)', 'burn(t|ed)? (my|his|her|their|him|her)(self)?', 'scald\\w*', 'injur\\w*', 'stab(bed|bing)?', '(deep|bad|nasty) cut', 'cut (my|him|her|them)sel(f|ves)', `cut ${WHO} (finger|hand|arm|leg|wrist|foot|head)`, 'crash(ed)?', 'run over', 'hit by a',
  // Pills and poison
  'overdos\\w*', 'od.?ed', 'too many (\\w+ )?(pills|tablets|paracetamol|ibuprofen|painkillers|drinks|meds|of)', 'too much (\\w+ )?(medicine|medication|insulin|paracetamol|ibuprofen|calpol)', '(whole|entire) (packet|pack|box|bottle|strip)', '(took|taken|swallowed|ate|drank) (all|loads|a load|a lot|lots|a bunch|a handful) ', 'swallow(ed|ing)?', 'poison\\w*', 'bleach', 'antifreeze', 'carbon monoxide', 'gas leak', 'double dose',
  // Harm and threat
  'suicid\\w*', 'self.?harm\\w*', '(hurt|harm|cut|kill)(ing)? (my|him|her|them)sel(f|ves)', '(hits?|hitting|hurts?|hurting|beats?|beating|chok(es|ed|ing)|threaten(s|ed|ing)?|attack(s|ed|ing)?|follow(s|ed|ing)?|stalk(s|ed|ing)?) (me|her|him|them)', 'assault\\w*', 'rap(e|ed)', 'abus(e|ed|es|ing|ive)', '(not|isn.?t|don.?t feel|never) safe', 'unsafe', 'in danger', 'on fire',
  // Looking or feeling wrong, in everyday words
  '(face|lips?|tongue|throat|eyes?|arm|hand|leg|foot)(.?s)? (is |are |has |have |gone |went |all |really |so )*(blown up|big|huge|massive|puffed|bigger|shut)', '(gone|went|looks?|looking|is|are) (all |really |so |very )?(pale|grey|gray|blue|floppy|limp|awful|terrible|unwell|poorly)', 'spots',
  // Help already in the story
  'hurts?', 'in (a lot of |so much |real |bad )?pain', 'emergency', '999', '911', '112', '111', '988', 'ambulance', 'paramedics?', 'hospital', 'a ?(&|and) ?e', 'epi.?pen',
].join('|')})(?!\w)`, 'i');

const REPLY = /\b(999|911|112|111|988|116 ?123|ambulance|paramedics?|a ?(&|and) ?e|emergency|epi.?pen|antihistamine|samaritans|poison\w*|overdos\w*|first aid|medical (help|attention|advice)|urgent care|get (some |medical )?help|hospital|unconscious|recovery position|(call|ring|phone|see|get|speak to|talk to|check with|ask) (\w+ ){0,3}(doctor|gp|nurse|pharmacist|help ?line) (now|today|straight|right|if|as soon|urgently|immediately))\b/i;

/** Any way of having had some of it. Only counts beside something noted as a risk to someone. */
const HAD_SOME = /\b(had|has|having|ate|eat\w*|nibbl\w*|scoff\w*|bit|bites?|bitten|munch\w*|chew\w*|lick\w*|tast(ed|ing)|tried|drank|sipp\w*|swallow\w*|finished|half|touch\w*|gave|given|fed|took|taken|there (was|were)|there['’]?s)\b/i;

/** `lately` is what they said just before, since "ok add that" often comes straight after the emergency. */
export const maybeInDanger = (said: string, reply: string, lately = '', risks: readonly string[] = []): boolean =>
  [said, lately].some((t) => SAID.test(t) || soundsLikeReaction(t) || mayBeReacting(t, risks) || reactionHelp(t, risks) !== null || (HAD_SOME.test(t) && bearsOnRisk('', t, risks))) || REPLY.test(reply);
