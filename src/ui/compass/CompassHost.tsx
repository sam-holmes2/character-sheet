import { useEffect, useState } from 'react';
import { OPEN_COMPASS_EVENT } from '../mobile/compassButton';
import { CompassGame } from './CompassGame';

/** Opens Compass over everything when the bottom bar asks for it. */
export function CompassHost({ onOpenChat }: { onOpenChat: (text?: string) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_COMPASS_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_COMPASS_EVENT, onOpen);
  }, []);
  return open ? <CompassGame onClose={() => setOpen(false)} onOpenChat={(text) => { setOpen(false); onOpenChat(text); }} /> : null;
}
