import { useEffect, useState } from 'react';
import { askToKeepData, keepDataStatus, type KeepData } from '../../adapters/keepData';

const WORDS: Record<KeepData, string> = {
  kept: 'This browser has agreed not to clear your sheet when space runs low.',
  'not-kept': 'This browser may clear your sheet if space runs low.',
  unknown: 'This browser does not say whether it will keep your sheet if space runs low, so keep a backup.',
};

/** Web only: what the browser itself says about keeping the sheet, with a way to ask it. */
export function KeepDataRow() {
  const [status, setStatus] = useState<KeepData | null>(null);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    let active = true;
    void keepDataStatus().then((s) => { if (active) setStatus(s); });
    return () => { active = false; };
  }, []);
  if (!status) return null;
  const ask = async () => {
    const answer = await askToKeepData();
    setStatus(answer);
    setRefused(answer === 'not-kept');
  };
  return (
    <div className="cs-settings-drive" data-keep-data={status}>
      <span role="status">{refused ? 'The browser said no for now, so keep a backup. It may agree once you have used the sheet more.' : WORDS[status]}</span>
      {status === 'not-kept' && <button type="button" className="cs-btn" onClick={() => void ask()}>Ask it to keep my sheet</button>}
    </div>
  );
}
