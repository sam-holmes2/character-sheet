import type { TestProject } from 'vitest/node';
import { onePlace } from './one-at-a-time.ts';

/** Whether a run is big enough to share the Mac: all the tests, a folder of them, or more than five files. */
export const isBigRun = (filters: string[]) =>
  !filters.length || filters.length > 5 || filters.some((f) => !/\.test\.[cm]?tsx?(:\d+)?$/.test(f));

/** Unit tests started outside the queue take turns too. A few named files, or a run that stays open to watch, never wait. */
export default async function unitTestsInTurn(project: TestProject): Promise<(() => void) | undefined> {
  // Vitest keeps the file names it was given here, but leaves them out of its types.
  const { filenamePattern = [] } = project.vitest as { filenamePattern?: string[] };
  if (project.config.watch || !isBigRun(filenamePattern)) return;
  return onePlace('unit tests');
}
