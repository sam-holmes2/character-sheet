import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// Browsers on a desktop have no keyboard to cover the page, so only the phone test shows this breaking.
it('Android makes room for the keyboard as well as the system bars', () => {
  const activity = readFileSync('android/app/src/main/java/uk/samholmes/charactersheet/MainActivity.java', 'utf8');
  expect(activity).toContain('WindowInsetsCompat.Type.ime()');
  expect(activity.indexOf('keepPageAboveKeyboard();')).toBeGreaterThan(activity.indexOf('super.onCreate('));
  expect(readFileSync('android/app/src/main/AndroidManifest.xml', 'utf8')).toContain('adjustResize');
});
