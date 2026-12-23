import { describe, expect, it } from 'vitest';
import { importV1ToV2 } from '../domain/importV1';
import { PlainError, plainWords } from '../domain/plainError';
import { driveWords } from './driveWords';

describe('error messages people see', () => {
  it('never shows a technical message', () => {
    let thrown: unknown;
    try { importV1ToV2('nonsense'); } catch (err) { thrown = err; }
    expect(plainWords(thrown, 'That file did not open.')).toBe('That file did not open.');
    expect(plainWords(new PlainError('Our words.'), 'x')).toBe('Our words.');
    for (const raw of [new Error('Google Drive request failed (500): <html>'), new Error('Drive checkpoint refused: it has no sheet'), 'Google Drive request failed (401): invalid credentials']) {
      expect(driveWords(raw, true, true)).not.toMatch(/\d{3}|html|checkpoint|credentials/);
    }
  });

  it('blames the connection only when it is the connection', () => {
    expect(driveWords(new TypeError('Failed to fetch'), true, true)).toContain('could not reach');
    expect(driveWords(new Error('Google Drive request failed (500)'), true, true)).not.toContain('could not reach');
    expect(driveWords(new Error('Google Drive request failed (401)'), true, true)).toContain('sign in again');
  });

  it('never says changes are saved when they are not', () => {
    for (const err of [new TypeError('Failed to fetch'), new Error('x'), new Error('Google Drive request failed (401)')]) {
      expect(driveWords(err, false, true)).toContain('not saved yet');
    }
  });
});
