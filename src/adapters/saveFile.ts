import { registerPlugin } from '@capacitor/core';
import { isNativeApp } from '../platform';

/** android/.../BackupFilePlugin.java: the system "Save to" picker. The app's web view ignores downloads. */
const BackupFile = registerPlugin<{
  save(options: { filename: string; json: string }): Promise<{ saved: boolean }>;
}>('BackupFile');

/** Saves a file the player keeps. Resolves false if they closed the picker without saving. */
export async function saveJsonFile(filename: string, json: string): Promise<boolean> {
  if (isNativeApp()) return (await BackupFile.save({ filename, json })).saved;
  const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
