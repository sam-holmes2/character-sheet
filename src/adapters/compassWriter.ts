import type { CompassMemory } from '../domain/compass';
import { buildWriting, readWriting, withWriting, WRITING_SCHEMA } from '../domain/compassWriting';
import type { SheetV2 } from '../domain/types';
import { loadCompanion } from './companionStore';
import { loadCompass, saveCompass } from './compassStore';
import { askGemini } from './gemini';

let writing: Promise<CompassMemory> | null = null;

/** One request for every mood, only ever to the Lite models: a free key gets few of the best ones a day, and Chat needs those. Carries on if Compass is closed, and never runs twice at once. */
export function writeQuestions(key: string, sheet: SheetV2, todayIso: string): Promise<CompassMemory> {
  writing ??= (async () => {
    const [companion, before] = await Promise.all([loadCompanion(), loadCompass()]);
    const nowTime = new Date().toTimeString().slice(0, 5);
    const raw = await askGemini(key, buildWriting(sheet, companion, before, todayIso, nowTime), [{ from: 'me', text: 'Write my questions.' }], WRITING_SCHEMA, 'lite');
    const fresh = readWriting(raw, sheet, companion, todayIso, () => `c-${crypto.randomUUID().slice(0, 8)}`);
    // Read again: they may have answered some while this was being written.
    const next = withWriting(await loadCompass(), fresh, new Date().toISOString());
    await saveCompass(next);
    return next;
  })().finally(() => { writing = null; });
  return writing;
}
