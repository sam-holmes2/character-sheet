import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeStandInData, refuseOwnersServer, refuseRealData } from './standInData';

let root: string;
let samos: string;
let empty: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cs-stand-in-test-'));
  samos = join(root, 'real-samos');
  empty = join(root, 'empty');
  mkdirSync(join(samos, '.scripts'), { recursive: true });
  writeFileSync(join(samos, '.scripts', 'cards.py'), '');
  writeFileSync(join(samos, '.scripts', 'private.json'), 'made up');
  writeFileSync(join(samos, 'PRIVATE.md'), 'made up');
  mkdirSync(empty);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('stand-in data for a test server', () => {
  it('gives an empty sheet folder and only the scripts, passes the check, and leaves the real scripts alone when removed', () => {
    const made = makeStandInData(samos);
    try {
      expect(readdirSync(made.env.CS_LOCAL_DATA)).toEqual([]);
      expect(readdirSync(made.env.SAMOS_DIR)).toEqual(['.scripts']);
      expect(readdirSync(join(made.env.SAMOS_DIR, '.scripts'))).toEqual(['cards.py']);
      // A copy: a script that follows links still finds itself here.
      expect(realpathSync(join(made.env.SAMOS_DIR, '.scripts', 'cards.py'))).toContain(realpathSync(made.env.SAMOS_DIR));
      expect(() => refuseRealData(made.env, samos)).not.toThrow();
    } finally {
      made.remove();
    }
    expect(existsSync(made.env.CS_LOCAL_DATA)).toBe(false);
    expect(existsSync(join(samos, '.scripts', 'cards.py'))).toBe(true);
  });

  it('leaves SAMOS_DIR out on a machine with no SamOS', () => {
    const made = makeStandInData(null);
    try {
      expect(Object.keys(made.env)).toEqual(['CS_LOCAL_DATA']);
      expect(() => refuseRealData(made.env, null)).not.toThrow();
    } finally {
      made.remove();
    }
  });

  it('refuses when CS_LOCAL_DATA is unset, empty or missing', () => {
    expect(() => refuseRealData({}, samos)).toThrow(/CS_LOCAL_DATA is not set/);
    expect(() => refuseRealData({ CS_LOCAL_DATA: '' }, samos)).toThrow(/CS_LOCAL_DATA is not set/);
    expect(() => refuseRealData({ CS_LOCAL_DATA: join(root, 'nowhere') }, samos)).toThrow(/not a folder that exists/);
  });

  it('refuses a folder holding a sheet, even through a link, without naming it', () => {
    const sheet = join(root, 'secret-name');
    mkdirSync(sheet);
    writeFileSync(join(sheet, 'my-sheet.json'), '{"name":"Robin"}');
    symlinkSync(sheet, join(root, 'link'));
    for (const dir of [sheet, join(root, 'link')]) {
      expect(() => refuseRealData({ CS_LOCAL_DATA: dir }, samos)).toThrow(/^(?!.*(secret-name|Robin)).*holds a real sheet/);
    }
  });

  it('refuses the real SamOS folder by any name, and as a card store', () => {
    symlinkSync(samos, join(root, 'samos-link'));
    for (const name of ['SAMOS_DIR', 'CS_CARDS_VAULT', 'SAMOS_VAULT']) {
      for (const dir of [samos, join(root, 'samos-link'), join(samos, '.scripts')]) {
        expect(() => refuseRealData({ CS_LOCAL_DATA: empty, [name]: dir }, samos)).toThrow(`${name} is the owner's real SamOS folder`);
      }
    }
  });

  it('refuses the owner\'s own server', () => {
    expect(() => refuseOwnersServer('http://127.0.0.1:5173/')).toThrow(/5173/);
    expect(() => refuseOwnersServer('http://localhost:5173')).toThrow(/5173/);
    expect(() => refuseOwnersServer('http://127.0.0.1:4173')).not.toThrow();
  });
});

/** Without `configFile: false` Vite loads vite.config.ts, and with it any add-on named in CS_PLUGIN. */
it('every Vite server in a browser test leaves the config file, and so the add-on, out', () => {
  const dir = join(import.meta.dirname, '..', 'tests', 'e2e');
  const servers = readdirSync(dir).filter((f) => f.endsWith('.spec.ts')).flatMap((file) => {
    const text = readFileSync(join(dir, file), 'utf8');
    if (!/from 'vite'/.test(text)) return [];
    return text.split(/\bcreateServer\(/).slice(1).map((call) => ({ file, safe: /^\s*\{[^{}]*\bconfigFile: false\b/.test(call) }));
  });
  expect(servers.length).toBeGreaterThan(0);
  expect(servers.filter((s) => !s.safe)).toEqual([]);
});
