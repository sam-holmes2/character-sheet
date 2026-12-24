/** Reads what someone typed under "What do you have?", with no AI: `2 dumbbells, a chair and a trampoline`. */
import { EQUIPMENT_IDS, type EquipmentId } from './exerciseLibrary';

const WORDS: Record<EquipmentId, RegExp> = {
  dumbbells: /\b(dumb ?-?bells?|dbs?|hand weights?)\b/i,
  kettlebell: /\b(kettle ?-?bells?|kbs?)\b/i,
  barbell: /\b(bar ?-?bells?|olympic bar)\b/i,
  'pullup-bar': /\b((pull|chin)(ing)?[- ]?ups? ?-?(bar|station|tower)|door(way)? bar)\b/i,
  bands: /\b(resistance|exercise|elastic|stretchy|long|loop) ?bands?\b|\bbands\b/i,
  straps: /\b((suspension|gymnastics?|trx) ?(straps?|trainers?|rings?)?|gym rings|rings)\b/i,
  bench: /\bbench(es)?\b/i,
  chair: /\b(chairs?|stools?)\b/i,
  step: /\b(steps?|stairs?|staircase|plyo box|step ?-?up box)\b/i,
  backpack: /\b(back ?-?packs?|rucksacks?|school ?bags?)\b/i,
  gym: /\bfull(y equipped)? gym\b|\bgym (member\w*|pass)\b|\bmember of (a|the|my) .{0,20}gym\b/i,
};
/** Things every exercise here already assumes, or words for having nothing. */
const NOTHING_NEEDED = /\b(nothing|none|no (equipment|kit|gear)|floor|walls?|mats?|rugs?|carpet|towels?|body ?weight|myself|just me|space|room|door ?(way|frame)?s?)\b/i;
const WITHOUT = /^(no|not|without|don['’]?t have|haven['’]?t got|except|but no|but not)\b|\b(broken|don['’]?t have|haven['’]?t got|sold)\b/i;
const FILLER = /^((i|we)(['’]ve| have)?( also)?( only| just)?( got| own)?|there(['’]s| is| are)|and|also|plus|maybe|only|just|a|an|the|my|our|some|one|two|three|four|couple of|pair of|set of|sets of|few|old|about|\d+(\.\d+)? ?(x|kgs?|kilos?|lbs?|pounds?)?|x)\s+/i;

const bare = (item: string) => {
  let text = item.trim().replace(/[.!?]+$/, '');
  for (let next = text.replace(FILLER, ''); next !== text; next = text.replace(FILLER, '')) text = next;
  return text.trim();
};

/** A gym at home, work or anywhere else could hold anything, so I ask rather than guess. */
const SOME_GYM = /\bgym\b/i;

/** What I have exercises for, the things named that I do not in the person's own words, and whether to ask what their gym has. */
export function readEquipment(text: string): { have: EquipmentId[]; unknown: string[]; askGym: boolean } {
  let askGym = false;
  const have = new Set<EquipmentId>();
  const gone = new Set<EquipmentId>();
  const unknown: string[] = [];
  for (const item of text.split(/[,;\n&+/]|\.\s|\b(?:and|plus|with)\b|(?=\bbut\b)/i)) {
    const words = bare(item.replace(/^\s*but\s+(?!no)/i, ''));
    if (!words) continue;
    const found = EQUIPMENT_IDS.filter((id) => WORDS[id].test(words));
    if (!found.length && SOME_GYM.test(words)) {
      askGym ||= !WITHOUT.test(item.trim());
      continue;
    }
    for (const id of found) (WITHOUT.test(item.trim()) ? gone : have).add(id);
    if (!found.length && !WITHOUT.test(item.trim()) && !NOTHING_NEEDED.test(words) && /[a-z]{3}/i.test(words) && !unknown.includes(words)) unknown.push(words);
  }
  return { have: EQUIPMENT_IDS.filter((id) => have.has(id) && !gone.has(id)), unknown, askGym };
}
