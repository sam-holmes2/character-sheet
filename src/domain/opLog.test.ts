import { expect, it } from 'vitest';
import { applySheetOperations } from './actions';
import { createDemoSheet } from './demoSheet';
import { normalizeV2 } from './importV1';
import { asV204, opsForLog } from './olderSync';
import { makeRecord } from './opLog';
import type { SheetOperation, SheetV2 } from './types';

const sheet = createDemoSheet('2026-12-23');
const quest = sheet.quests[0];
const logged = (op: SheetOperation, from: SheetV2 = sheet) => makeRecord('d', 1, op, from, '2026-12-23T10:00:00.000Z', '2026-12-23').op;

it('logs a mark that says on or off as it was said, and works out only one that does not', () => {
  const marked: SheetV2 = { ...sheet, quests: [{ ...quest, sensitive: true, pinned: true }] };
  for (const type of ['toggleSensitive', 'togglePin'] as const) {
    expect(logged({ type, targetKind: 'quest', id: quest.id, on: true }, marked)).toMatchObject({ on: true });
    expect(logged({ type, targetKind: 'quest', id: quest.id }, marked)).toMatchObject({ on: false });
  }
  const ally = { ...sheet.allies[0], pinnedToHeader: true };
  expect(logged({ type: 'togglePinAlly', allyId: ally.id, on: true }, { ...sheet, allies: [ally] })).toMatchObject({ on: true });
});

it('drops an emptied Quest field an older app kept as null, and never fills in Quests that are missing', () => {
  const raw = JSON.parse(JSON.stringify({ ...sheet, quests: [{ ...quest, scheduledDate: null }] }));
  expect(normalizeV2(raw).quests[0]).not.toHaveProperty('scheduledDate');
  delete raw.quests;
  expect(normalizeV2(raw).quests).toBeUndefined();
});

it('keeps a mark that is already set on a device still on v2.0.4, which only flips', () => {
  const [skill, enemy, ally] = [sheet.skills[0], sheet.enemies[0], sheet.allies[0]];
  const marked: SheetV2 = {
    ...sheet,
    quests: [{ ...quest, sensitive: true, pinned: true }],
    skills: [{ ...skill, sensitive: true, pinned: true }],
    enemies: [{ ...enemy, sensitive: true, pinned: true }],
    allies: [{ ...ally, pinnedToHeader: true }],
  };
  const rows = (['toggleSensitive', 'togglePin'] as const).flatMap((type) =>
    ([['quest', quest.id], ['skill', skill.id], ['enemy', enemy.id]] as const).map(([targetKind, id]): SheetOperation => ({ type, targetKind, id, on: true })));
  const marks = (s: SheetV2) => [s.quests, s.skills, s.enemies].map(([r]) => [r.sensitive, r.pinned]).concat([[s.allies[0].pinnedToHeader]]);
  for (const op of [...rows, { type: 'togglePinAlly', allyId: ally.id, on: true } as const]) {
    const after = applySheetOperations(marked, [op], '2026-12-23').sheet;
    const sent = opsForLog(logged(op, marked), marked, after);
    expect(marks(applySheetOperations(marked, sent, '2026-12-23').sheet), `here: ${JSON.stringify(op)}`).toEqual(marks(marked));
    expect(marks(applySheetOperations(marked, sent.map(asV204), '2026-12-23').sheet), `v2.0.4: ${JSON.stringify(op)}`).toEqual(marks(marked));
  }
  // A real change still goes as the flip v2.0.4 understands.
  expect(opsForLog({ type: 'toggleSensitive', targetKind: 'quest', id: quest.id, on: false }, marked, marked)).toEqual([{ type: 'toggleSensitive', targetKind: 'quest', id: quest.id, on: false }]);
});
