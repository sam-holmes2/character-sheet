import type { NewQuestInput, SheetOperation, SheetV2 } from './types';

const plain = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * A Quest they marked private stays private when it is added again, whichever way it is added, and
 * even when the first one is in the bin. The new Quest carries the mark itself. A mark sent after it
 * would flip, so one repeated could make a private Quest public.
 */
export function keepPrivate(ops: readonly SheetOperation[], sheet: SheetV2): SheetOperation[] {
  const all = [...sheet.quests, ...(sheet.questBin ?? []).flatMap((b) => [b.quest, ...b.children])];
  const names = new Set(all.filter((q) => q.sensitive).map((q) => plain(q.title)));
  const added = new Set(ops.flatMap((op) => (op.type === 'addQuest' && op.quest.id ? [op.quest.id] : [])));
  const marked = new Set(ops.flatMap((op) => (op.type === 'toggleSensitive' && op.targetKind === 'quest' && added.has(op.id) ? [op.id] : [])));
  const kept = (quest: NewQuestInput): NewQuestInput => (names.has(plain(quest.title)) || marked.has(quest.id ?? '') ? { ...quest, sensitive: true } : quest);
  return ops.flatMap((op): SheetOperation[] => {
    if (op.type === 'addQuest') return [{ ...op, quest: kept(op.quest) }];
    if (op.type === 'importQuests') return [{ ...op, quests: op.quests.map(kept) }];
    return op.type === 'toggleSensitive' && op.targetKind === 'quest' && marked.has(op.id) ? [] : [op];
  });
}

/**
 * What is saved and sent to their other devices. An app from before a new Quest could carry the mark
 * adds it as public, and if it is the one that rebuilds the shared sheet, public it stays. So the mark
 * is also set in a second step every version knows. It sets rather than flips, so repeating it is safe.
 */
export function sayPrivateTwice(ops: readonly SheetOperation[]): SheetOperation[] {
  const named = (quest: NewQuestInput): NewQuestInput => (quest.sensitive && !quest.id?.trim() ? { ...quest, id: `quest-${crypto.randomUUID()}` } : quest);
  return ops.flatMap((op): SheetOperation[] => {
    if (op.type !== 'addQuest' && op.type !== 'importQuests') return [op];
    const quests = (op.type === 'addQuest' ? [op.quest] : op.quests).map(named);
    const marks = quests.flatMap((q): SheetOperation[] => (q.sensitive ? [{ type: 'updateQuest', questId: q.id!.trim(), patch: { sensitive: true } }] : []));
    return [op.type === 'addQuest' ? { ...op, quest: quests[0] } : { ...op, quests }, ...marks];
  });
}
