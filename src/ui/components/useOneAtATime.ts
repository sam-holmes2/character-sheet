import { useCallback, useRef } from 'react';

/**
 * Drops a second press that lands before the first has finished. A disabled button is not enough: two quick
 * presses can both arrive before the page is drawn again.
 */
export function useOneAtATime(): (job: () => Promise<void>) => Promise<void> {
  const busy = useRef(false);
  return useCallback(async (job) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await job();
    } finally {
      busy.current = false;
    }
  }, []);
}
