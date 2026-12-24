import { useEffect, useRef, useState } from 'react';

/**
 * Unsaved words, held until they are saved or thrown away on purpose. They are kept for this tab, so they
 * outlast a reload or a phone clearing the page away. Nothing here is saved to the sheet or leaves the device.
 */
const drafts = new Map<string, unknown>();
const PREFIX = 'cs-draft:';
const tab = (): Storage | null => {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null; // storage is blocked: drafts last until a reload
  }
};

export function readDraft<T>(key: string): T | undefined {
  if (drafts.has(key)) return drafts.get(key) as T;
  try {
    const saved = tab()?.getItem(PREFIX + key);
    return saved ? (JSON.parse(saved) as T) : undefined;
  } catch {
    return undefined;
  }
}
export function keepDraft(key: string, value: unknown): void {
  drafts.set(key, value);
  try {
    tab()?.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    // full: it is still held while the app is open
  }
}
export function dropDraft(key: string): void {
  drafts.delete(key);
  try {
    tab()?.removeItem(PREFIX + key);
  } catch {
    // nothing was stored
  }
}
export const hasDraft = (key: string): boolean => readDraft(key) !== undefined;

/**
 * CS-5: state for a form that may be closed by accident. What was typed comes back when the same form
 * opens again, until `dropDraft` is called on save, delete or an explicit cancel.
 */
export function useKeptDraft<T>(key: string, initial: T): [T, (patch: Partial<T>) => void] {
  const [value, setValue] = useState<T>(() => readDraft<T>(key) ?? initial);
  const patch = (change: Partial<T>) => {
    const next = { ...value, ...change };
    keepDraft(key, next);
    setValue(next);
  };
  return [value, patch];
}

/** Saves what is typed when its screen closes, for a box that otherwise saves on leaving it. Escape closes without that. */
export function useSaveOnClose(save: () => void): void {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => () => latest.current(), []);
}
