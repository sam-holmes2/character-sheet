import { NEW_MEMORY, type CompassMemory } from '../domain/compass';
import { inStore, readKey } from './chatLog';

/** Beside the sheet and chats in the on-device database, so app updates and backups keep it. */
const COMPASS_KEY = 'compass';

export async function loadCompass(): Promise<CompassMemory> {
  return { ...NEW_MEMORY, ...(await readKey<CompassMemory>(COMPASS_KEY)) };
}

export function saveCompass(next: CompassMemory): Promise<void> {
  return inStore('readwrite', (store) => {
    store.put(next, COMPASS_KEY);
  });
}
