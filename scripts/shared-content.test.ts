/**
 * Everything the app ships as an example, idea or default must be on the approved list in
 * docs/shared-content.md, so nobody's own life can become the shared app by accident. New words fail
 * here until someone reads them and adds the line by hand.
 *
 * Adding a list of shared content? Put it in SHARED below, run this test, and copy the lines it prints.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { ALLY_PICKER_KEYS } from '../src/assets/allyArt';
import { ALLY_STOCK_ART } from '../src/assets/allyStockArt';
import { DEFAULT_ACTIVITY_MENUS } from '../src/domain/activityMenu';
import { CORE_ARMOURY } from '../src/domain/armoury';
import { CORE_BESTIARY, CORE_CLASSES } from '../src/domain/catalogue';
import { createDemoSheet } from '../src/domain/demoSheet';
import { COOLDOWN, EQUIPMENT, EXERCISES, WARMUP } from '../src/domain/exerciseLibrary';
import { LIFE_LANES } from '../src/domain/lifeTimeline';
import { CORE_MODES, CORE_MOVE_SUBS, MODE_META } from '../src/domain/modeInference';
import { MODE_INFO, SHEETY } from '../src/domain/modes';
import { createStarterSheet } from '../src/domain/seedSheet';
import { SHARED_EXAMPLES } from '../src/domain/sharedExamples';
import type { SheetV2 } from '../src/domain/types';

const ROOT = join(import.meta.dirname, '..');
const LIST = 'docs/shared-content.md';

/** Section heading, then the content it covers. The key is the export's name where it has one. */
const SHARED: Record<string, { from: string[]; content: () => unknown }> = {
  Activities: { from: ['DEFAULT_ACTIVITY_MENUS'], content: () => DEFAULT_ACTIVITY_MENUS },
  'Examples to tap and add': { from: ['SHARED_EXAMPLES'], content: () => SHARED_EXAMPLES },
  Skills: { from: ['CORE_CLASSES'], content: () => CORE_CLASSES },
  Enemies: { from: ['CORE_BESTIARY'], content: () => CORE_BESTIARY },
  'Weapons and armour': { from: ['CORE_ARMOURY'], content: () => CORE_ARMOURY },
  'Ally pictures': { from: [], content: () => [ALLY_PICKER_KEYS, Object.values(ALLY_STOCK_ART).map((a) => [a.label, a.hint])] },
  'Modes and timeline lanes': { from: ['CORE_MODES', 'CORE_MOVE_SUBS'], content: () => [CORE_MODES.map((m) => [m, MODE_META[m]!.hint]), CORE_MOVE_SUBS, LIFE_LANES] },
  Exercises: { from: ['EQUIPMENT', 'EXERCISES', 'WARMUP', 'COOLDOWN'], content: () => [EQUIPMENT.map((e) => [e.label, e.workout]), [...EXERCISES, ...WARMUP, ...COOLDOWN].map((e) => [e.name, e.dose, e.cue])] },
  'Ways the sheet can talk': { from: [], content: () => [SHEETY, ...Object.values(MODE_INFO)] },
  'Example words in empty boxes': { from: [], content: placeholders },
  'Steve, the example player': { from: [], content: () => ownWords(createDemoSheet('2026-09-19')) },
  'Juniper, the test player': { from: [], content: () => ownWords(createStarterSheet('2026-09-19')) },
};

/** Settings, not content. */
const NOT_CONTENT = new Set(['DEFAULT_NATIVE_NOTIFY_PREFS', 'DEFAULT_CAPABILITIES', 'DEFAULT_HEADER_CONFIG', 'DEFAULT_OUTREACH', 'DEFAULT_SENSITIVE_WORDS', 'DEFAULT_LOCAL_LLM_URLS', 'DEFAULT_LOCAL_LLM_MODELS']);

/** A made-up player's own words. The skills, enemies and activities everyone gets are listed once, above. */
function ownWords(sheet: SheetV2): unknown {
  const shared = new Set([...lines(CORE_CLASSES), ...lines(CORE_BESTIARY), ...lines(DEFAULT_ACTIVITY_MENUS), ...lines(CORE_ARMOURY)]);
  return lines(sheet).filter((l) => !shared.has(l));
}

function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) && !/\.(test|fixture)\./.test(e.name) ? [`${dir}/${e.name}`] : []);
}

function placeholders(): string[] {
  return sources('src/ui').flatMap((f) => {
    const text = readFileSync(join(ROOT, f), 'utf8');
    return [
      ...[...text.matchAll(/placeholder="([^"]+)"/g)].map((m) => m[1]!),
      ...[...text.matchAll(/['"`]((?:e\.g\.|[Ss]uch as|[Ff]or example)[^'"`\n]+)['"`]/g)].map((m) => m[1]!),
    ];
  });
}

/** Every piece of readable text in some content: no ids, keys, dates, times or file names. */
function lines(content: unknown): string[] {
  const out = new Set<string>();
  const walk = (v: unknown, key = ''): void => {
    if (typeof v === 'string') {
      // A made-up player's logged amounts change daily; the words around them do not.
      const text = v.replace(/\s+/g, ' ').trim().replace(/: \d+ (minutes|pages)$/, ': # $1').replace(/HP assessment is \d+/, 'HP assessment is #');
      if (/[a-z]/i.test(text) && !/^(id|key|kind|type|element|role|status|source|category|lane|art|icon|.*(Id|Ids|Key|Kind|Type|At|Art))$/.test(key)
        && !/^\d{4}-\d{2}-\d{2}|^\/assets\/|^https?:/.test(text)) out.add(text);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(content);
  return [...out];
}

function approved(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  let at: Set<string> | undefined;
  for (const line of readFileSync(join(ROOT, LIST), 'utf8').split('\n')) {
    if (line.startsWith('## ')) out.set(line.slice(3).trim(), (at = new Set()));
    else if (line.startsWith('- ')) at?.add(line.slice(2).trim());
  }
  return out;
}

it.each(Object.keys(SHARED))('%s: everything shipped is on the approved list, and nothing on it is out of date', (section) => {
  const list = approved().get(section) ?? new Set<string>();
  const now = lines(SHARED[section]!.content());
  const added = now.filter((l) => !list.has(l));
  const gone = [...list].filter((l) => !now.includes(l));
  const message = [
    ...(added.length ? [`Not approved as shared. Read each line first. If it comes from a real person's life, move it to their private add-on. If it could be anyone's, add it under "## ${section}" in ${LIST}:`, ...added.map((l) => `- ${l}`)] : []),
    ...(gone.length ? [`No longer in the app. Remove from "## ${section}" in ${LIST}:`, ...gone.map((l) => `- ${l}`)] : []),
  ].join('\n');
  expect(added.length + gone.length, message).toBe(0);
});

it('no list of shared content is left out of this check', () => {
  const known = new Set([...Object.values(SHARED).flatMap((s) => s.from), ...NOT_CONTENT]);
  const missed = sources('src').flatMap((f) =>
    [...readFileSync(join(ROOT, f), 'utf8').matchAll(/^(?:export )?const ((?:DEFAULT|CORE|STARTER|SHARED|SAMPLE|EXAMPLE|STOCK)_[A-Z_]+)\b[^=\n]*= *[[{]/gm)]
      .map((m) => m[1]!).filter((name) => !known.has(name)).map((name) => `${name} in ${f}`));
  expect(missed, 'Add each one to SHARED in scripts/shared-content.test.ts, or to NOT_CONTENT if it is only a setting').toEqual([]);
});
