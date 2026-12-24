import { describe, expect, it } from 'vitest';
import { ALLY_PICKER_KEYS, displayedAllyKey } from '../assets/allyArt';
import { getClassArt, getCreatureArt } from '../assets/artManifest';
import { importV1ToV2 } from './importV1';
import { ALLY_PICTURES, QUICKSTART_PROMPT, readQuickstartReply } from './quickstart';

/** The example sheet printed inside the prompt itself, so the two cannot drift apart. */
const example = () => QUICKSTART_PROMPT.slice(QUICKSTART_PROMPT.indexOf('{\n'), QUICKSTART_PROMPT.indexOf('\nRules:'));

describe('quickstart (CS-164)', () => {
  it('imports the shape the prompt asks for, with art and the ally pinned', () => {
    const sheet = importV1ToV2(readQuickstartReply(`Here you go!\n\`\`\`json\n${example()}\n\`\`\`\nPin these: ...`));
    expect(sheet).toMatchObject({ name: 'Name', level: 1, xpTotal: 0, xpToNext: 500 });
    expect(sheet.skills[0].counterEnemyIds).toEqual(['enemy-1']);
    expect(getClassArt(sheet.skills[0].classArtKey)).toBeTruthy();
    expect(getCreatureArt(sheet.enemies[0].creatureKey)).toBeTruthy();
    expect(sheet.allies[0].pinnedToHeader).toBe(true);
    expect(sheet.quests.map((q) => q.kind)).toEqual(['side', 'regular']);
    expect(sheet.inventory).toHaveLength(2);
  });

  it('offers every ally picture the app can show, and none that would appear as something else', () => {
    expect([...ALLY_PICTURES].sort()).toEqual([...ALLY_PICKER_KEYS].sort());
    expect(ALLY_PICTURES).toEqual(expect.arrayContaining(['CatLong', 'CatShort', 'WarmMug']));
    expect(ALLY_PICTURES.filter((k) => displayedAllyKey(k) !== k)).toEqual([]);
  });

  it.each(['', 'Question 3 of 10', '{"name": "Half', '[1]', '{"summary":"x"}'])('refuses %j', (text) => {
    expect(() => readQuickstartReply(text)).toThrow(/whole code block/);
  });
});
