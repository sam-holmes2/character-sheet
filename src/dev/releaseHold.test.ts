import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, it } from 'vitest';
import { releaseHold } from './releaseHold';

const root = mkdtempSync(join(tmpdir(), 'release-hold-'));
const write = (file: string, text: string) => writeFileSync(join(root, file), text);
afterAll(() => rmSync(root, { recursive: true, force: true }));

it('refuses until every part a release needs is in, and names only what is missing', () => {
  mkdirSync(join(root, 'src/adapters'), { recursive: true });
  mkdirSync(join(root, 'src/domain'));
  expect(releaseHold(root)).toMatch(/older-sync[\s\S]*sync-safety[\s\S]*hidden-names/);
  write('src/adapters/opSync.ts', "import { opsForLog } from '../domain/olderSync';");
  write('src/domain/egress.ts', '');
  expect(releaseHold(root)).not.toContain('older-sync');
  expect(releaseHold(root)).toMatch(/sync-safety[\s\S]*hidden-names/);
  write('src/adapters/opSync.ts', "import { opsForLog } from '../domain/olderSync';\nimport { holdsAllSince } from '../domain/opLog';");
  expect(releaseHold(root)).not.toContain('sync-safety');
  write('src/domain/egress.ts', 'export function mentionsSensitive() {}');
  expect(releaseHold(root)).toContain('hidden-allies-gear');
  write('src/domain/egress.ts', 'export function mentionsSensitive() {}\nfunction withoutNames() {}');
  expect(releaseHold(root)).toBeNull();
});
