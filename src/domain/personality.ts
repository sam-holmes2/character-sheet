/**
 * CS-164: the sheet's personality is one short list of plain lines that chat and Settings both change. How deep it
 * goes and how hard it nudges are read from those lines, so no hidden setting can disagree with them. When two
 * lines clash, the newest (the last) wins. Every change keeps the version before it.
 */
export type Depth = 'light' | 'some' | 'deep';
export type Push = 'gentle' | 'steady' | 'firm';

export interface HasPersonality {
  /** One line each. An older note is simply its first line, word for word. */
  style: string;
  /** From before depth had a line of its own. Read until the next change, then dropped. */
  depth?: Depth;
  /** Earlier versions, newest last. */
  styleWas?: { at: string; style: string }[];
}

export const STYLE_MAX = 1_200;
const LINE_MAX = 200;
const VERSIONS_KEPT = 20;

export const STYLE_PRESETS = [
  { label: 'Chatty friend', style: 'A chatty friend: light and playful, curious about my life, and asks how things went.' },
  { label: 'Plain and quiet', style: 'Plain, friendly and brief. Little personality. Only ask when it helps.' },
  { label: 'Coach', style: 'A coach: help me pick a next step, check in on it and nudge me, with no guilt.' },
  { label: 'Kind friend', style: 'A kind friend: listen first, be warm, and do not rush to fix things.' },
  { label: 'Clear thinker', style: 'A clear thinker: help me untangle things and see them another way.' },
  { label: 'Playful', style: 'Playful: keep it light and lean into the game.' },
  { label: 'Just the sheet', style: 'Just the sheet: brief and practical, with no small talk or questions about my life.' },
] as const;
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

const isPreset = (l: string) => STYLE_PRESETS.some((p) => norm(p.style) === norm(l));

/** A preset takes the place of the last preset, and leaves the player's own lines alone. Tapped again, it goes. */
export function togglePreset(style: string, preset: string): string {
  if (linesOf(style).some((l) => norm(l) === norm(preset))) return linesOf(style).filter((l) => norm(l) !== norm(preset)).join('\n');
  // First, so that what they wrote themselves still wins over it.
  const next = [preset, ...linesOf(style).filter((l) => !isPreset(l))].join('\n');
  return next.length > STYLE_MAX ? style : next;
}

export const withPush = (style: string, push: Push): string => put(style, PUSH_LINES[push], (l) => !!exactly(PUSH_LINES, l));

/** Whether a message may be asking the sheet itself to change, so the model can be reminded to save it, not only agree. */
export const asksToChange = (said: string) =>
  /\b((can|could|will|would) you (please )?(not|stop|be|talk|speak|sound|act|call|ask|push|nudge|check)|(stop|quit) (\w+ing|being)|(be|talk|speak|act|sound) (a bit |a little |much |way )?(more|less|like|\w+er)\b|call me|(push|nudge|chase|remind|tease) me|don['’]?t (be|ask|call|push|nag|talk|say|use)|(ask|talk) (me )?(more|less|fewer)|your (tone|personality)|from now on)\b/i.test(said);

const DEPTH_ASKED = /\b(light\w*|deep\w*|shallow\w*|fun|personal|heavy|intense|serious\w*|nosy|probing|prying|much|easier)\b/i;

/**
 * One change asked for in chat, kept in the player's own words as the last line, where it wins. The model only points
 * at the words: a quick one rewrote or dropped other lines when it was trusted to edit them (real runs, 22 Dec 2026).
 */
export function changeFromChat(c: HasPersonality, said: string, quoted: string, depth: Depth | undefined): string {
  let style = c.depth && depthOf({ style: c.style }) !== c.depth ? put(c.style, DEPTH_LINES[c.depth], () => false) : c.style;
  const flat = said.replace(/\s+/g, ' ').trim();
  const at = quoted.trim() ? norm(flat).indexOf(norm(quoted)) : -1;
  // Words it did not say are never saved as theirs. If the quote is off but they plainly asked, the message is the line.
  const line = at >= 0 ? flat.slice(at, at + norm(quoted).length) : quoted.trim() && asksToChange(flat) ? flat : '';
  if (line && line.length <= LINE_MAX) {
    const pushes = pushIn(line);
    const deepens = depthIn(line);
    // A control's line of the same kind goes, so Gentle, Steady and Firm never sit there contradicting it.
    style = put(style, line, (l) => (!!pushes && !!exactly(PUSH_LINES, l)) || (!!deepens && !!exactly(DEPTH_LINES, l)));
  }
  const askedDepth = depth && DEPTH_ASKED.test(flat) && !(depth === 'light' && /\b(more serious|deeper)\b/i.test(flat));
  if (askedDepth && depthOf({ style }) !== depth) style = put(style, DEPTH_LINES[depth], (l) => !!exactly(DEPTH_LINES, l));
  return style;
}
