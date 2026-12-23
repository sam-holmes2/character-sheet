import { NEW_COMPANION, type Companion } from '../domain/companion';
import { COMPANION_KEY, inStore, readKey } from './chatLog';

/** CS-164: beside the sheet and chats in the on-device database, so app updates and backups keep it. */
export async function loadCompanion(): Promise<Companion> {
  return { ...NEW_COMPANION, ...(await readKey<Companion>(COMPANION_KEY)) };
}

export function saveCompanion(next: Companion): Promise<void> {
  return inStore('readwrite', (store) => {
    store.put(next, COMPANION_KEY);
  });
}
