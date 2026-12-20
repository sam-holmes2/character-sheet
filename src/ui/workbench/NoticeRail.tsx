import { useSheetStore } from '../../state/useSheetStore';

export function NoticeRail() {
  const { lastNotice, dismissNotice } = useSheetStore();

  // Minimal: only speak up for a fresh notice. Undo lives once, in the dock.
  if (!lastNotice) return null;

  return (
    <aside
      className="cs-notice-rail"
      aria-label="Status and Undo"
      onContextMenu={(e) => {
        e.preventDefault();
        dismissNotice();
      }}
      title="Right-click to dismiss"
    >
      <span className="cs-notice-text" title={lastNotice}>
        {lastNotice}
      </span>
      {(
        <button
          type="button"
          className="cs-btn"
          onClick={dismissNotice}
          aria-label="Dismiss notice"
        >
          ×
        </button>
      )}
    </aside>
  );
}
