import { useRef } from 'react';
import { PAINTED_ART } from '../../assets/artManifest';
import { useEscapeClose } from '../components/useEscapeClose';
import { CheckInSliders } from './CheckInSliders';

interface CheckInDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function CheckInDrawer({ open, onClose }: CheckInDrawerProps) {
  const flushRef = useRef<(() => void) | null>(null);
  // CS-5: Escape, X and outside-click keep a typed note (one Undo step).
  const closeKeepingNote = () => {
    flushRef.current?.();
    onClose();
  };

  useEscapeClose(open, closeKeepingNote);

  if (!open) return null;

  return (
    <div
      className="cs-backdrop is-center"
      role="dialog"
      aria-modal="true"
      aria-label="Check-in"
      onClick={closeKeepingNote}
    >
      <div className="cs-modal cs-modal-checkin" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <img
              src={PAINTED_ART.uiTimer}
              alt=""
              style={{ width: 58, height: 58, objectFit: 'contain' }}
            />
            <div>
              <strong style={{ color: 'var(--cs-brass)', fontFamily: 'var(--cs-font-display)', fontSize: '1.05rem' }}>
                Check-in
              </strong>
            </div>
          </div>

          <button type="button" className="cs-btn" onClick={closeKeepingNote}>
            Close
          </button>
        </div>

        <CheckInSliders onSaved={onClose} flushRef={flushRef} />
      </div>
    </div>
  );
}
