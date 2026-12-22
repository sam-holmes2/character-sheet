import { NEW_COMPANION, type Companion } from '../domain/companion';
import { inStore } from './chatLog';

/** CS-164: beside the sheet and chats in the on-device database, so app updates and backups keep it. */
export const COMPANION_KEY = 'companion';

export async function loadCompanion(): Promise<Companion> {
  let saved: Companion | undefined;
  await inStore('readonly', (store) => {
    const req = store.get(COMPANION_KEY);
    req.onsuccess = () => {
      saved = req.result as Companion | undefined;
    };
  });
  return { ...NEW_COMPANION, ...saved };
}

export function saveCompanion(next: Companion): Promise<void> {
  return inStore('readwrite', (store) => {
    store.put(next, COMPANION_KEY);
  });
}
