import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { changesId, requireApprovedChanges, sharedChanges } from './release-changes';

const before = '## Skills\n- Bard\n- Monk\n';
const now = '## Skills\n- Bard\n\n## Activities\n- Go for a walk\n';

it('names what a release adds and removes', () => {
  expect(sharedChanges(before, now)).toEqual([
    { section: 'Skills', added: [], removed: ['Monk'] },
    { section: 'Activities', added: ['Go for a walk'], removed: [] },
  ]);
});

it('refuses a release until exactly these changes are approved', () => {
  const root = mkdtempSync(join(tmpdir(), 'release-changes-'));
  const list = (text: string) => writeFileSync(join(root, 'docs', 'shared-content.md'), text);
  mkdirSync(join(root, 'docs'));
  mkdirSync(join(root, 'personal'));
  list(now);
  expect(() => requireApprovedChanges(root, before)).toThrow('not approved');
  writeFileSync(join(root, 'personal', 'release-approvals.json'), JSON.stringify({ [changesId(sharedChanges(before, now))]: 'c_0123456789' }));
  expect(() => requireApprovedChanges(root, before)).not.toThrow();
  list(`${now}- Call a friend\n`);
  expect(() => requireApprovedChanges(root, before)).toThrow('not approved');
  list(before);
  expect(() => requireApprovedChanges(root, before)).not.toThrow();
});
