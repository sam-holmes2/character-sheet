/**
 * Last gate before a signed APK is published: node scripts/check-release-apk.ts app.apk
 * Installed phones update by themselves, so this blocks an APK they would refuse or that would strand their data.
 */
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** What installed phones already have. Changing any of these cuts them off from updates or from their own sheet. */
export const INSTALLED = {
  appId: 'uk.samholmes.charactersheet',
  certSha256: 'feaebd95ced4c00647e49fc9b718b8fa0ef308c943f15c42c86c074eed7f8375',
  /** v2.0.0-build.13. Raise after each release. */
  versionCode: 20000013,
  storageNames: ['character_sheet_v2', 'cs-op-sync'],
};

export interface ApkFacts {
  certs: string[];
  appId: string;
  versionCode: number;
  debuggable: boolean;
  capacitor: { server?: Record<string, unknown> };
  script: string;
}

export function releaseProblems(apk: ApkFacts): string[] {
  const problems: string[] = [];
  if (apk.certs.length !== 1 || apk.certs[0] !== INSTALLED.certSha256) problems.push('signed with a different key: phones would refuse it');
  if (apk.appId !== INSTALLED.appId) problems.push(`app id is ${apk.appId}: it would install as a second, empty app`);
  if (!(apk.versionCode > INSTALLED.versionCode)) problems.push(`version code ${apk.versionCode} is not above ${INSTALLED.versionCode}`);
  if (apk.debuggable) problems.push('this is a debug build');
  // Saved sheets belong to https://localhost. Any other address starts with empty storage.
  const { hostname, androidScheme, url } = apk.capacitor.server ?? {};
  if ((hostname ?? 'localhost') !== 'localhost' || (androidScheme ?? 'https') !== 'https' || url !== undefined) problems.push('the app address changed: saved sheets would not be found');
  for (const name of INSTALLED.storageNames) if (!apk.script.includes(name)) problems.push(`storage "${name}" is missing: saved sheets would not be found`);
  return problems;
}

export function readApk(path: string, sdk: string): ApkFacts {
  const versions = readdirSync(join(sdk, 'build-tools')).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const tools = join(sdk, 'build-tools', versions.at(-1)!);
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const badging = run(join(tools, 'aapt2'), 'dump', 'badging', path);
  const signing = run(join(tools, 'apksigner'), 'verify', '--print-certs', path);
  return {
    certs: [...signing.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/g)].map((m) => m[1]),
    appId: /package: name='([^']+)'/.exec(badging)?.[1] ?? '',
    versionCode: Number(/versionCode='(\d+)'/.exec(badging)?.[1]),
    debuggable: badging.includes('application-debuggable'),
    capacitor: JSON.parse(run('unzip', '-p', path, 'assets/capacitor.config.json')) as ApkFacts['capacitor'],
    script: run('unzip', '-p', path, 'assets/public/assets/index-*.js'),
  };
}

if (import.meta.main) {
  const [apk, ...extra] = process.argv.slice(2);
  const sdk = process.env.ANDROID_HOME;
  if (!apk || extra.length || !sdk) throw Error('Usage: ANDROID_HOME=... node scripts/check-release-apk.ts <one apk>');
  const problems = releaseProblems(readApk(apk, sdk));
  if (problems.length) {
    console.error(`Do not publish ${apk}:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log('Installed phones can take this update and keep their data.');
}
