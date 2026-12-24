/**
 * CS-164: the sheet's personality is one short list of plain lines that chat and Settings both change. How deep it
 * goes and how hard it nudges are read from those lines, so no hidden setting can disagree with them. When two
 * lines clash, the newest (the last) wins. Every change keeps the version before it.
 * CS-537: beside it is a note on how to coach them: how blunt to be, what angle helps and what has worked.
 */
import type { HasMode, Mode } from './modes';
import { isSensitive } from './recall';

export type Depth = 'light' | 'some' | 'deep';
export type Push = 'gentle' | 'steady' | 'firm';

export interface HasPersonality {
  /** One line each. An older note is simply its first line, word for word. */
  style: string;
  /** From before depth had a line of its own. Read until the next change, then dropped. */
  depth?: Depth;
  /** Earlier versions, newest last. */
  styleWas?: { at: string; style: string }[];
  coach?: CoachNote;
}

export interface CoachNote {
  /** One line each, like the personality. */
  text: string;
  /** Marked sensitive: it stays on the device and shapes nothing. */
  sensitive?: boolean;
  /** Earlier versions, newest last. */
  was?: { at: string; style: string }[];
}

export const STYLE_MAX = 1_200;
const LINE_MAX = 200;
const VERSIONS_KEPT = 20;

/** Once buttons in Settings, now chosen with a mode. Still read, since people have these lines saved. */
export const PUSH_LINES: Record<Push, string> = {
  gentle: 'Go gently. Suggest things, but don’t chase me.',
  steady: 'Check in on what I said I would do.',
  firm: 'Be firm. Say it straight and don’t let me off easily.',
};
const DEPTH_LINES: Record<Depth, string> = {
  light: 'Keep it light and everyday.',
  some: 'Everyday questions, with a thoughtful one now and then.',
  deep: 'Go deep. Ask me things that make me think.',
};

const LIGHT = /\b(light(er|hearted)?|playful|fun(ny)?|silly|jok(e|es|ey|y)|easy(going)?|breezy|casual|cheerful|quiet|brief|not (too |so |that )?(deep|heavy|serious|personal|intense))\b/i;
const DEEP = /\b(deep(er|ly)?|dig|prob(e|ing)|untangle|soul[- ]searching|big questions)\b/i;
const SOFT = /\b(gentl[ey]|gentler|no pressure|(don['’]?t|do not|stop|less|never|no) (push|pushing|nag|nagging|nudge|nudging|nudges|chase|chasing))\b/i;
const HARD = /\b(firm(er|ly)?|strict(er)?|tough love|no excuses|(push|nudge|chase) me (more|hard(er)?)|hold me to|(don['’]?t|do not|never) let me off)\b/i;
const STEADY = /\b(coach|nudge|push me|check in on|accountab\w+|keep me on track)\b/i;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
export const linesOf = (style: string) => style.split('\n').map((l) => l.trim()).filter(Boolean);

function newest<T>(style: string, read: (line: string) => T | undefined): T | undefined {
  for (const line of linesOf(style).reverse()) {
    const found = read(line);
    if (found) return found;
  }
  return undefined;
}
const exactly = <K extends string>(lines: Record<K, string>, line: string) => (Object.keys(lines) as K[]).find((k) => norm(lines[k]) === norm(line));
const depthIn = (line: string): Depth | undefined => exactly(DEPTH_LINES, line) ?? (LIGHT.test(line) ? 'light' : DEEP.test(line) ? 'deep' : undefined);

const pushIn = (l: string): Push | undefined => exactly(PUSH_LINES, l) ?? (SOFT.test(l) ? 'gentle' : HARD.test(l) ? 'firm' : STEADY.test(l) ? 'steady' : undefined);

/** How personal the questions get. A sheet that knows nothing yet stays light. */
export function depthOf({ depth, style }: Pick<HasPersonality, 'depth' | 'style'>): Depth {
  if (depth) return depth;
  return style.trim() ? newest(style, depthIn) ?? 'some' : 'light';
}

/** Only when they asked for one, so that otherwise the mode decides what to ask. */
export const depthAsked = ({ depth, style }: Pick<HasPersonality, 'depth' | 'style'>): Depth | undefined => depth ?? newest(style, depthIn);

/** How hard it nudges. Gentle until they ask for more. */
export const pushOf = ({ style }: Pick<HasPersonality, 'style'>): Push => newest(style, pushIn) ?? 'gentle';

/** Every change goes through here, so the version before is always kept. */
export function withStyle<T extends HasPersonality>(c: T, style: string, at: string): T {
  const next = linesOf(style).join('\n').slice(0, STYLE_MAX);
  if (next === c.style) return c;
  const was = c.style.trim() ? [...(c.styleWas ?? []), { at, style: c.style }].slice(-VERSIONS_KEPT) : c.styleWas;
  return { ...c, style: next, depth: undefined, ...(was ? { styleWas: was } : {}) };
}

/** Puts one line last, where it wins, in place of the lines it replaces. With no room, nothing the player wrote is lost. */
function put(style: string, line: string, replaces: (l: string) => boolean): string {
  const next = [...linesOf(style).filter((l) => norm(l) !== norm(line) && !replaces(l)), line].join('\n');
  return next.length > STYLE_MAX ? style : next;
}

/** Whether a message may be asking the sheet itself to change, so the model can be reminded to save it, not only agree. */
export const asksToChange = (said: string) =>
  /\b((can|could|will|would) you (please )?(not|stop|be|talk|speak|sound|act|call|ask|push|nudge|check)|(stop|quit) (\w+ing|being)|(be|talk|speak|act|sound) (a bit |a little |much |way )?(more|less|like|\w+er)\b|call me|(push|nudge|chase|remind|tease) me|don['’]?t (be|ask|call|push|nag|talk|say|use)|(ask|talk) (me )?(more|less|fewer)|your (tone|personality)|from now on)\b/i.test(said);

const DEPTH_ASKED = /\b(light\w*|deep\w*|shallow\w*|fun|personal|heavy|intense|serious\w*|nosy|probing|prying|much|easier)\b/i;

const flatten = (said: string) => said.replace(/\s+/g, ' ').trim();
/** Words they did not say are never saved as theirs. If the quote is off but they plainly asked, the message is the line. */
function lineFrom(flat: string, quoted: string): string {
  const at = quoted.trim() ? norm(flat).indexOf(norm(quoted)) : -1;
  const line = at >= 0 ? flat.slice(at, at + norm(quoted).length) : quoted.trim() && asksToChange(flat) ? flat : '';
  return line.length <= LINE_MAX ? line : '';
}

/**
 * One change asked for in chat, kept in the player's own words as the last line, where it wins. The model only points
 * at the words: a quick one rewrote or dropped other lines when it was trusted to edit them (real runs, 22 Dec 2026).
 */
export function changeFromChat(c: HasPersonality, said: string, quoted: string, depth: Depth | undefined): string {
  let style = c.depth && depthOf({ style: c.style }) !== c.depth ? put(c.style, DEPTH_LINES[c.depth], () => false) : c.style;
  const flat = flatten(said);
  const line = lineFrom(flat, quoted);
  if (line) {
    const pushes = pushIn(line);
    const deepens = depthIn(line);
    // A control's line of the same kind goes, so Gentle, Steady and Firm never sit there contradicting it.
    style = put(style, line, (l) => (!!pushes && !!exactly(PUSH_LINES, l)) || (!!deepens && !!exactly(DEPTH_LINES, l)));
  }
  const askedDepth = depth && DEPTH_ASKED.test(flat) && !(depth === 'light' && /\b(more serious|deeper)\b/i.test(flat));
  if (askedDepth && depthOf({ style }) !== depth) style = put(style, DEPTH_LINES[depth], (l) => !!exactly(DEPTH_LINES, l));
  return style;
}

const BLUNT = /\b(blunt\w*|direct(ly|ness)?|straight(er|forward)?(?! away)|frank\w*|honest\w*|harsh\w*|tough\w*|soft(er|en|ly)?|gentl(e|er|y)|kinder|kindly|(be|more|less|so) kind|sugar-?\s?coat\w*)\b/i;
const WORKS = /\b((works?|worked|helps?|helped|motivates?|motivated) (\w+ ){0,3}me\b|gets? me (going|moving|started)|puts? me off|I (do|work|respond) (well|better|best)|(that|this|what) (\w+ )?(works|worked|helps|helped)\b)/i;
/** The whole message asks it to be blunter or softer. Quick models agree to that and save nothing. */
const ONLY_BLUNT = /^(please |(can|could|will|would) you (please )?|just )?(be|talk|speak) (a (little )?bit |a little |much |way |even )?(blunter|straighter|franker|harsher|tougher|softer|gentler|kinder|(more|less) (blunt|direct|straight|frank|honest|harsh|tough|soft|gentle|kind)(ly)?)( (with|to) me)?,?( please)?[.!?]*$/i;

/** Whether they are saying what helps them act, or puts them off, so the model can be reminded to save it. */
export const saysWhatWorks = (said: string) => WORKS.test(said);

/** What they asked to change: the words the model pointed at, or a plain "be blunter" it missed. */
export const askedFor = (said: string, quoted: string) => quoted.trim() || (ONLY_BLUNT.test(flatten(said)) ? flatten(said) : '');

/** Every change to the note goes through here, so the version before is always kept. */
export function withCoachNote<T extends HasPersonality>(c: T, text: string, at: string): T {
  const now = { style: c.coach?.text ?? '', styleWas: c.coach?.was };
  const next = withStyle<HasPersonality>(now, text, at);
  return next === now ? c : { ...c, coach: { ...c.coach, text: next.style, ...(next.styleWas ? { was: next.styleWas } : {}) } };
}

export const withCoachPrivate = <T extends HasPersonality>(c: T, sensitive: boolean): T => ({ ...c, coach: { text: '', ...c.coach, sensitive } });

/** The note as an AI may see it: nothing once it is marked sensitive. */
export const coachToSend = ({ coach }: Pick<HasPersonality, 'coach'>): string => (coach?.sensitive ? '' : coach?.text.trim() ?? '');

/**
 * Where a change asked for in chat belongs, in their own words. How blunt to be and what works go in the coaching note.
 * With that marked sensitive they go in the personality instead, or they would change nothing.
 */
export function coachFromChat(c: HasPersonality, said: string, quoted: string): { text: string; line: string; forStyle: string } {
  const text = c.coach?.text ?? '';
  const line = lineFrom(flatten(said), quoted);
  const works = WORKS.test(line);
  if (!line || c.coach?.sensitive || !(works || BLUNT.test(line))) return { text, line: '', forStyle: quoted };
  // Something private is for them to write down, not for chat to add.
  if (isSensitive(line)) return { text, line: '', forStyle: works ? '' : quoted };
  const next = put(text, line, () => false);
  // "Be gentler" is about nudging too, which is read from the personality.
  return next === text ? { text, line: '', forStyle: quoted } : { text: next, line, forStyle: !works && pushIn(line) ? quoted : '' };
}

/** How things were before a reply changed them. Only what it changed is here. */
export interface BeforeChat extends Pick<HasPersonality, 'depth'> {
  style?: string;
  coach?: string;
  /** The mode before, or null when none had been picked. */
  mode?: Mode | null;
}
export function undoFromChat<T extends HasPersonality & HasMode>(now: T, before: BeforeChat, at: string): T {
  const c = before.mode === undefined ? now : { ...now, mode: before.mode ?? undefined };
  // Puts the depth back too, for a note from before it had a line of its own.
  const styled = before.style === undefined ? c : { ...withStyle(c, before.style, at), depth: before.depth };
  return before.coach === undefined ? styled : withCoachNote(styled, before.coach, at);
}
