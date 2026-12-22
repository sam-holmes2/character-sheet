import { useSensitiveHidden } from '../sensitiveMode';
import { Tooltip } from '../components/Tooltip';

/** Dock button: blur anything awkward before showing CS to someone. */
export function SensitiveButton() {
  const [hidden, setHidden] = useSensitiveHidden();
  return (
    <Tooltip content={hidden ? 'Sensitive things are blurred. Click to show them again.' : 'Blur anything awkward, Compass questions included, before showing CS to someone.'}>
      <button
        type="button"
        className={`cs-dock-btn cs-dock-sensitive ${hidden ? 'is-on' : ''}`}
        aria-pressed={hidden}
        onClick={() => setHidden(!hidden)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
          <circle cx="12" cy="12" r="3" />
          {hidden ? <path d="M4 20L20 4" /> : null}
        </svg>
        <span>{hidden ? 'Hiding sensitive' : 'Showing all'}</span>
      </button>
    </Tooltip>
  );
}
