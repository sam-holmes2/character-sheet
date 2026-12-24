import { useEffect, useMemo, useState } from 'react';
import { loadCompanion } from '../adapters/companionStore';
import type { SheetV2 } from '../domain/types';
import { whatMatters, type TalkedAbout, type WhatMatters } from '../domain/whatMatters';

/** What to feature on the Sheet. Chats are read once, as it opens, so nothing swaps under a thumb while they look at it. */
export function useWhatMatters(sheet: SheetV2, todayIso: string): WhatMatters {
  const [talked, setTalked] = useState<readonly TalkedAbout[]>([]);
  useEffect(() => {
    let here = true;
    void loadCompanion().then((c) => { if (here) setTalked(c.talked ?? []); }, () => undefined);
    return () => { here = false; };
  }, []);
  return useMemo(() => whatMatters(sheet, talked, todayIso), [sheet, talked, todayIso]);
}
