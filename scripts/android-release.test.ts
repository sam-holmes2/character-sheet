import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { INSTALLED, releaseProblems, type ApkFacts } from './check-release-apk';

const good: ApkFacts = {
  certs: [INSTALLED.certSha256], appId: INSTALLED.appId, versionCode: INSTALLED.versionCode + 1,
  debuggable: false, capacitor: {}, script: INSTALLED.storageNames.join(),
};

describe('release APK gate', () => {
  it('passes an update installed phones can take', () => expect(releaseProblems(good)).toEqual([]));

  it.each<[string, Partial<ApkFacts>]>([
    ['another signing key', { certs: ['0'.repeat(64)] }],
    ['no signature', { certs: [] }],
    ['a second signer', { certs: [INSTALLED.certSha256, '0'.repeat(64)] }],
    ['another app id', { appId: 'uk.samholmes.other' }],
    ['the version already out', { versionCode: INSTALLED.versionCode }],
    ['an unreadable version', { versionCode: NaN }],
    ['a debug build', { debuggable: true }],
    ['a moved web address', { capacitor: { server: { hostname: 'app.local' } } }],
    ['renamed storage', { script: 'character_sheet_v3 cs-op-sync' }],
  ])('blocks %s', (_name, change) => expect(releaseProblems({ ...good, ...change })).toHaveLength(1));
});

describe('release workflow', () => {
  const text = readFileSync('.github/workflows/release-android.yml', 'utf8');
  const step = (name: string) => text.split(/\n(?= {6}- )/).find((s) => s.includes(name)) ?? '';

  it('reads the signing key only on a version tag', () => {
    expect(step('Is a signing key configured')).toContain("if: startsWith(github.ref, 'refs/tags/v')");
    expect(step('Build signed APK')).toContain("if: steps.keys.outputs.present == 'true'");
  });

  it('checks the scan and the APK before anything is handed to publish', () => {
    const at = (s: string) => { expect(text).toContain(s); return text.indexOf(s); };
    expect(at('Scanned-tree: $(git rev-parse')).toBeLessThan(at('Is a signing key configured'));
    expect(at('Build signed APK')).toBeLessThan(at('scripts/check-release-apk.ts'));
    expect(at('scripts/check-release-apk.ts')).toBeLessThan(at('actions/upload-artifact'));
  });

  it('builds version tags only in the signing repo, never from the plain tag publishing leaves on the public repo', () => {
    const job = text.split('\n  publish:')[0];
    expect(job).toContain("if: github.ref == 'refs/heads/main' || (startsWith(github.ref, 'refs/tags/v') && github.repository != 'sam-holmes2/character-sheet')");
    expect(text).toContain('gh release create "$TAG" character-sheet-*.apk --repo sam-holmes2/character-sheet');
  });

  it('never swaps a published APK', () => expect(text).not.toContain('--clobber'));
});
