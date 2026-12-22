import { rmSync, existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { collectPrivateInputs, scanTreeForLeaks } from './export-public.ts';
import { findSamosDir } from './samosDir.ts';
import { findBoundaryViolations } from './check-boundary.ts';

function files(root: string, rel = ''): string[] {
  const path = join(root, rel);
  const stat = lstatSync(path);
  if (stat.isDirectory()) return readdirSync(path).flatMap(name => files(root, join(rel, name)));
  if (!stat.isFile()) throw Error('Only regular files allowed in core builds: ' + rel);
  return [rel];
}

export function checkInputs(root: string) {
  const inputs = ['vite.config.ts', 'capacitor.config.ts'].flatMap(name => existsSync(join(root, name)) ? files(root, name) : []);
  const violations = findBoundaryViolations(root);
  if (violations.length) throw Error('Private import in core: ' + violations[0]);
  for (const dir of ['src', 'public', 'index.html']) {
    for (const rel of files(root, dir)) {
      inputs.push(rel);
      if (/\/(personal|local-data|AISB)\//i.test(rel)) throw Error('Private build input: ' + rel);
      if (/^(index\.html|src\/.+\.(tsx?|css)|src\/(domain\/demo\/steve|assets\/allyPaintings)\.json)$/.test(rel)) continue;
      if (/^public\/(_headers|manifest\.webmanifest|sw\.js|assets\/[\w./-]+\.(webp|png|jpe?g|svg|ico|woff2?|mp3|ogg))$/.test(rel)) continue;
      throw Error('Unexpected core build input: ' + rel);
    }
  }
  return inputs;
}

// Private comparisons run before compilation. Only filenames leave this check.
export function screenInputs(root: string, inputs: string[], local: string) {
  const config = join(root, 'personal/samos-plugin/private-config.json');
  const vault = findSamosDir();
  for (const name of readdirSync(local).filter(n => n.endsWith('.json'))) {
    try { JSON.parse(readFileSync(join(local, name), 'utf8')); }
    catch { throw Error('Cannot screen unreadable local data'); }
  }
  const priv = collectPrivateInputs({
    localDataDir: local, privateConfigPath: config,
    trackedBirthdaysPath: vault && join(vault, 'AISB/state/tracked-birthdays.json'),
  });
  const hits = Object.values(scanTreeForLeaks(root, inputs, priv)).flat();
  if (hits.length) throw Error('Private content detected in ' + hits[0].split(' [')[0]);
}

export function verifyAndroid(web: string, android: string) {
  const expected = new Set(files(web));
  if (!expected.has('index.html')) throw Error('Missing web entry');
  for (const name of files(android)) {
    const bytes = readFileSync(join(android, name));
    if (!expected.delete(name)) {
      if ((name === 'cordova.js' || name === 'cordova_plugins.js') && !bytes.length) continue;
      throw Error('Unexpected Android asset: ' + name);
    }
    if (!bytes.equals(readFileSync(join(web, name)))) throw Error('Android differs from web: ' + name);
  }
  if (expected.size) throw Error('Android missing web asset: ' + [...expected][0]);
}

if (import.meta.main) {
  const target = process.argv[2];
  if (!['web', 'android', 'android-assets'].includes(target)) throw Error('Expected web or android');
  const root = process.cwd();
  const inputs = checkInputs(root);
  const installed = existsSync('personal/samos-plugin');
  const local = process.env.CS_LOCAL_DATA ?? (installed ? join(root, '..', 'character-sheet', 'local-data') : join(root, 'local-data'));
  if (installed && (!existsSync('personal/samos-plugin/private-config.json') || !existsSync(join(local, 'my-sheet.json')))) throw Error('Missing private scan inputs');
  if (installed || process.env.CS_LOCAL_DATA || existsSync(local)) screenInputs(root, inputs, local);
  const env = { ...process.env };
  if (existsSync(local)) env.CS_LOCAL_DATA = local;
  delete env.CS_PLUGIN;
  // Never pass signing credentials to frontend tooling.
  for (const key of Object.keys(env)) if (/^(RELEASE_|ANDROID_KEYSTORE|GH_TOKEN|GITHUB_TOKEN)/.test(key)) delete env[key];
  for (const key of Object.keys(env)) if (key.startsWith('VITE_')) delete env[key];
  if (target === 'web' && process.env.VITE_DEFAULT_SHEET === 'steve') env.VITE_DEFAULT_SHEET = 'steve';
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, args, { env, stdio: 'inherit' });
  run('tsc', '--noEmit');
  // A phone build must never replace the verified website demo, or vice versa.
  const output = target === 'web' ? 'dist' : 'android/build/web';
  if (target === 'web') rmSync('.vite/verify-steve', { force: true });
  run('vite', 'build', '--outDir', output);
  run(process.execPath, 'scripts/check-egress-dist.ts', output);
  if (target !== 'web') {
    // Gradle has already configured native dependencies. Only refresh its web assets.
    run('cap', target === 'android' ? 'sync' : 'copy', 'android');
    const assets = 'android/app/src/main/assets';
    for (const path of files(assets)) {
      if (!path.startsWith('public/') && !['capacitor.config.json', 'capacitor.plugins.json'].includes(path)) {
        throw Error('Unexpected native asset: ' + path);
      }
    }
    verifyAndroid(output, join(assets, 'public'));
    console.log('Android assets match the checked web build.');
  }
}
