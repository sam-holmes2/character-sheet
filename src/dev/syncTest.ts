import { GoogleDriveSignIn } from '../adapters/drive';
import { GoogleDriveOpTransport } from '../adapters/driveOpTransport';
import { MemoryOpSyncStore, OpSyncEngine } from '../adapters/opSync';
import { addQuest } from '../domain/actions';
import { toSyncPayload } from '../domain/egress';
import { createStarterSheet } from '../domain/seedSheet';
import type { SheetV2 } from '../domain/types';

/** Dev-only page (sync-test.html, not in the build): two pretend devices over the real Drive. */
const DAY = new Date().toISOString().slice(0, 10);
const RUN = new Date().toISOString().replace(/[:.]/g, '-');
const ROOT = `Character Sheet sync test ${RUN}`;

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const input = el<HTMLInputElement>('client');
input.value = localStorage.getItem('cs-sync-test-client') ?? '';

function check(label: string, ok: boolean): void {
  const li = document.createElement('li');
  li.className = ok ? 'ok' : 'bad';
  li.textContent = `${ok ? 'Pass' : 'FAIL'}: ${label}`;
  el('log').append(li);
  if (!ok) throw new Error(label);
}

const payload = (s: SheetV2): string => JSON.stringify(toSyncPayload(s));
const at = (): string => new Date().toISOString();

async function run(token: string): Promise<void> {
  const drive = () => new GoogleDriveOpTransport({ getToken: () => token, root: ROOT });
  const base = addQuest(createStarterSheet(DAY), { id: 'q-test', kind: 'regular', title: 'Test quest', xpReward: 20 }).sheet;
  const mac = await OpSyncEngine.open(new MemoryOpSyncStore(), drive(), base);
  const phone = await OpSyncEngine.open(new MemoryOpSyncStore(), drive(), base);

  const a0 = await mac.sync(base);
  check('first device creates the shared sheet', a0.status === 'synced');
  const b0 = await phone.sync(base);
  check('second device picks it up', b0.status === 'synced');

  // Both "offline": same quest ticked on each, plus one edit only the phone makes.
  let a = mac.record(a0.sheet, { type: 'toggleQuestDone', questId: 'q-test' }, at(), DAY).sheet;
  let b = phone.record(b0.sheet, { type: 'toggleQuestDone', questId: 'q-test' }, at(), DAY).sheet;
  b = phone.record(b, { type: 'updateMainQuest', patch: { title: 'Edited on the phone' } }, at(), DAY).sheet;
  for (let i = 0; i < 3; i += 1) {
    const ra = await mac.sync(a);
    const rb = await phone.sync(b);
    [a, b] = [ra.sheet, rb.sheet];
    if (i === 2) check('both devices report synced', ra.status === 'synced' && rb.status === 'synced');
  }
  check('both devices hold the same sheet', payload(a) === payload(b));
  check('the phone edit reached the computer', a.mainQuest.title === 'Edited on the phone');
  check('the double tick counted once', a.quests.find((q) => q.id === 'q-test')?.completedDates.length === 1);
  check('Drive refuses an out-of-date overwrite', await drive().probeConditionalWrites());
}

el('run').addEventListener('click', async () => {
  const button = el<HTMLButtonElement>('run');
  button.disabled = true;
  el('log').replaceChildren();
  el('result').textContent = 'Running…';
  try {
    localStorage.setItem('cs-sync-test-client', input.value.trim());
    const signIn = new GoogleDriveSignIn();
    await signIn.connect(input.value);
    await run(signIn.getToken());
    el('result').textContent = `All passed. Files are in Drive under “${ROOT}”; safe to bin.`;
  } catch (err) {
    el('result').textContent = `Stopped: ${err instanceof Error ? err.message : String(err)}`;
  } finally {
    button.disabled = false;
  }
});
