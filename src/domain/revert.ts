import { SYNC_KEYS } from './egress';
import type { SheetV2 } from './types';

/**
 * Undo as a reversing op (CS-12). Undo used to swap the whole sheet back, which would wipe
 * any change another device made in between. A revert restores only what the undone action
 * changed: per synced field, and inside id'd lists per entity, so unrelated edits survive.
 */

type Entity = { id: string } & Record<string, unknown>;

export type RevertPatch =
  /** Put a whole field back. */
  | { key: string; set: unknown }
  /** Put entities back by id: re-add or restore `upsert` (at their old index), drop `remove`. */
  | { key: string; upsert: { index: number; value: Entity }[]; remove: string[] };

function isEntityList(v: unknown): v is Entity[] {
  return Array.isArray(v) && v.every((e) => !!e && typeof e === 'object' && typeof (e as Entity).id === 'string');
}

function same(a: unknown, b: unknown): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/** Patches that turn `after` back into `before`, or null if the action changed no synced field. */
export function inverseOf(before: SheetV2, after: SheetV2): RevertPatch[] | null {
  const b = before as unknown as Record<string, unknown>;
  const a = after as unknown as Record<string, unknown>;
  const patches: RevertPatch[] = [];
  for (const key of SYNC_KEYS as string[]) {
    if (same(b[key], a[key])) continue;
    const prev = b[key];
    const next = a[key];
    if (isEntityList(prev) && isEntityList(next)) {
      const nextById = new Map(next.map((e) => [e.id, e]));
      const prevIds = new Set(prev.map((e) => e.id));
      const common = (list: Entity[]) => list.map((e) => e.id).filter((id) => prevIds.has(id) && nextById.has(id));
      if (!same(common(prev), common(next))) {
        patches.push({ key, set: structuredClone(prev) }); // a reorder: only the whole order restores it
        continue;
      }
      const upsert = prev
        .map((value, index) => ({ index, value }))
        .filter(({ value }) => !same(value, nextById.get(value.id)))
        .map(({ index, value }) => ({ index, value: structuredClone(value) }));
      const remove = next.filter((e) => !prevIds.has(e.id)).map((e) => e.id);
      patches.push({ key, upsert, remove });
    } else {
      patches.push({ key, set: prev === undefined ? null : structuredClone(prev) });
    }
  }
  return patches.length > 0 ? patches : null;
}

export function applyRevert(sheet: SheetV2, patches: readonly RevertPatch[]): SheetV2 {
  const out = { ...(sheet as unknown as Record<string, unknown>) };
  const allowed = new Set<string>(SYNC_KEYS as string[]);
  for (const p of patches) {
    if (!allowed.has(p.key)) continue; // never touch local-only fields from a synced op
    if ('set' in p) {
      if (p.set === null) delete out[p.key];
      else out[p.key] = structuredClone(p.set);
      continue;
    }
    const current = out[p.key];
    let list: Entity[] = isEntityList(current) ? current.filter((e) => !p.remove.includes(e.id)) : [];
    for (const { index, value } of [...p.upsert].sort((x, y) => x.index - y.index)) {
      const at = list.findIndex((e) => e.id === value.id);
      if (at >= 0) {
        list = list.map((e, i) => (i === at ? structuredClone(value) : e));
      } else {
        list = [...list.slice(0, index), structuredClone(value), ...list.slice(index)];
      }
    }
    out[p.key] = list;
  }
  return out as unknown as SheetV2;
}
