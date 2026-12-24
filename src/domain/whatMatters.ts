/**
 * CS-164: what the sheet brings forward by itself, so nobody has to arrange it. What someone chose by hand always wins,
 * then what they have been talking about this week, then the usual order. With no chat, nothing is different.
 * It only picks what is shown. It never adds, changes or pins anything.
 */
import { sortEnemiesByThreatPriority, sortSkillsByFocusPriority } from './belts';
import { naming, nameOf, newRow } from './chatChanges';
import { isSensitive } from './recall';
import { addDays } from './recurrence';
import type { AllyEntry, Enemy, InventoryItem, SheetOperation, SheetV2, SkillMastery } from './types';

export type TalkedKind = 'skill' | 'enemy' | 'ally' | 'item';
/** One thing on the sheet that came up in a chat on one day. Only which one, never what was said. */
export interface TalkedAbout { kind: TalkedKind; id: string; day: string; chatId: string }

const MOST_KEPT = 200;
const FOR_DAYS = 7;

/** Whether they named it: the whole name, or two telling words of a longer one. "Morning" alone is not "Quiet mornings". */
const said = (text: string, ...names: string[]) => names.some((n) => {
  const parts = n.split(/\s+/).filter((w) => naming(w, [w]));
  return parts.length > 0 && parts.filter((w) => naming(text, [w])).length >= Math.min(2, parts.length);
});

/** What this message was about, added to what came up before. The same list when nothing new did. */
export function talkedAbout(known: readonly TalkedAbout[], text: string, offers: readonly SheetOperation[], sheet: SheetV2, { day, chatId }: { day: string; chatId: string }): readonly TalkedAbout[] {
  const from = addDays(day, 1 - FOR_DAYS);
  const named: [TalkedKind, string][] = [
    ...sheet.skills.filter((s) => !s.sensitive && said(text, nameOf(s), s.className)).map((s): [TalkedKind, string] => ['skill', s.id]),
    ...sheet.enemies.filter((e) => !e.sensitive && said(text, nameOf(e), ...(e.minions ?? []).filter((m) => !m.sensitive).map((m) => m.name))).map((e): [TalkedKind, string] => ['enemy', e.id]),
    ...sheet.allies.filter((a) => a.kind !== 'scene' && said(text, a.name)).map((a): [TalkedKind, string] => ['ally', a.id]),
    ...sheet.inventory.filter((i) => said(text, i.name)).map((i): [TalkedKind, string] => ['item', i.id]),
    // Something new keeps this id if they tap it on, and means nothing if they do not.
    ...offers.flatMap((op): [TalkedKind, string][] => {
      const kind = ({ addSkill: 'skill', addEnemy: 'enemy', upsertAlly: 'ally', upsertInventoryItem: 'item' } as Partial<Record<SheetOperation['type'], TalkedKind>>)[op.type];
      const id = newRow(op)?.id;
      return kind && id ? [[kind, id]] : [];
    }),
  ];
  const recent = known.filter((t) => t.day >= from);
  const fresh = named.filter(([kind, id], i) => named.findIndex((n) => n[0] === kind && n[1] === id) === i && !recent.some((t) => t.kind === kind && t.id === id && t.day === day));
  return fresh.length ? [...recent, ...fresh.map(([kind, id]) => ({ kind, id, day, chatId }))].slice(-MOST_KEPT) : known;
}

/** `from` says where the reason came from, so a screen others may see can leave out that it was a chat. */
export interface Shown<T> { row: T; from: 'you' | 'chat' | 'usual'; why: string }
export interface WhatMatters {
  skill?: Shown<SkillMastery>;
  enemy?: Shown<Enemy>;
  ally?: Shown<AllyEntry>;
  value?: Shown<InventoryItem>;
  need?: Shown<InventoryItem>;
}

/** Private in any way: marked so, or plain from its words. */
const isPrivate = (row: { sensitive?: boolean; name: string; playerText?: { name?: string } }) => !!row.sensitive || isSensitive(`${row.name} ${row.playerText?.name ?? ''}`);

export function whatMatters(sheet: SheetV2, talked: readonly TalkedAbout[], todayIso: string): WhatMatters {
  const { headerConfig: cfg } = sheet;
  const from = addDays(todayIso, 1 - FOR_DAYS);
  const pick = <T extends { id: string; name: string; sensitive?: boolean }>(kind: TalkedKind, usual: readonly T[], chosen: (row: T) => boolean, why: string): Shown<T> | undefined => {
    const own = usual.find(chosen);
    if (own) return { row: own, from: 'you', why: 'You chose this' };
    // The number of days it came up, not of messages, so one long chat about one thing does not take over.
    const days = (row: T) => talked.filter((t) => t.kind === kind && t.id === row.id && t.day >= from && t.day <= todayIso).map((t) => t.day).sort();
    const [first] = usual.filter((r) => !isPrivate(r) && days(r).length).sort((a, b) => days(b).length - days(a).length || days(b).at(-1)!.localeCompare(days(a).at(-1)!));
    if (first) return { row: first, from: 'chat', why: days(first).at(-1) === todayIso ? 'You talked about this today' : 'You talked about this lately' };
    // A private one comes first only when they chose it, or there is nothing else.
    const row = usual.find((r) => !isPrivate(r)) ?? usual[0];
    return row && { row, from: 'usual', why };
  };
  const enemies = sortEnemiesByThreatPriority(sheet.enemies);
  const gear = (kind: InventoryItem['kind']) => sheet.inventory.filter((i) => i.kind === kind).sort((a, b) => a.priority - b.priority || (b.alignment ?? -1) - (a.alignment ?? -1));
  const has = <T extends { id: string }>(rows: readonly T[], id: string | undefined) => rows.some((r) => r.id === id);
  const skillId = has(sheet.skills, cfg.avatarSkillId) ? cfg.avatarSkillId : sheet.skills.find((s) => s.pinned)?.id;
  const enemySet = has(enemies, cfg.headerEnemyId);
  return {
    skill: pick('skill', sortSkillsByFocusPriority(sheet.skills), (s) => s.id === skillId, 'Matters most to grow'),
    enemy: pick('enemy', enemies, (e) => (enemySet ? e.id === cfg.headerEnemyId : !!e.pinned), 'Your biggest threat'),
    ally: pick('ally', sheet.allies.filter((a) => a.kind !== 'scene'), (a) => !!a.pinnedToHeader, 'On your side'),
    value: pick('item', gear('loot'), (i) => i.id === cfg.headerItemId, 'Matters to you'),
    need: pick('item', gear('essential'), (i) => i.id === cfg.headerItemId, 'Keeps you going'),
  };
}
