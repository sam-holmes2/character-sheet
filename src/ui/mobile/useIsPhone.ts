import { useEffect, useState } from 'react';
import { isNativeApp, PHONE_QUERY } from '../../platform';

/** The phone shell shows in the Android app and in any narrow browser window. */
export function useIsPhone(): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(PHONE_QUERY);
    const onChange = () => setNarrow(mq.matches);
    mq.addEventListener('change', onChange);
    onChange(); // A resize can land between the first render and this subscription.
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isNativeApp() || narrow;
}
