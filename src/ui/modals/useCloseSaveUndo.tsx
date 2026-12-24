import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { useIsPhone } from '../mobile/useIsPhone';
import './closeSaveToast.css';

interface Notice {
  key: number;
  text: string;
  /** The sheet just before the close-save, then the sheet it produced. */
  before: SheetV2;
  after: SheetV2 | null;
}

/**
 * CS-386: closing a changed existing editor saves once and offers one Undo. The Undo only shows
 * while the sheet is still exactly what that save produced, so a stale prompt can never revert a
 * later, unrelated edit. It leaves after ten seconds. Desktop only: the phone shell already announces every
 * change with its own Undo, so a second message here would sit on top of it.
 */
export function useCloseSaveUndo() {
  const { sheet, undo } = useSheetStore();
  const phone = useIsPhone();
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice) return;
    if (notice.after === null) {
      if (sheet !== notice.before) setNotice({ ...notice, after: sheet });
    } else if (sheet !== notice.after) {
      setNotice(null);
    }
  }, [sheet, notice]);

  useEffect(() => {
    if (!notice) return;
    const t = window.setTimeout(() => setNotice(null), 10_000);
    return () => window.clearTimeout(t);
  }, [notice?.key]);

  /** Call just before dispatching the save. */
  const announce = (text: string) => setNotice({ key: Date.now(), text, before: sheet, after: null });

  const node =
    !phone && notice && notice.after !== null && sheet === notice.after
      ? createPortal(
          // React clicks bubble through the portal: without this, Undo also closes the page that shows it.
          <div className="cs-close-save-toast" role="status" onClick={(e) => e.stopPropagation()}>
            <span>{notice.text}</span>
            <button
              type="button"
              className="cs-btn"
              onClick={() => {
                if (sheet === notice.after) undo();
                setNotice(null);
              }}
            >
              Undo
            </button>
          </div>,
          document.body,
        )
      : null;

  return { announce, node };
}
