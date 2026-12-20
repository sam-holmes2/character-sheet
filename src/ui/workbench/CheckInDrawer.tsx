import { useRef } from 'react';
import { PAINTED_ART } from '../../assets/artManifest';
import { useSheetStore } from '../../state/useSheetStore';
import { useEscapeClose } from '../components/useEscapeClose';
import { CheckInSliders } from './CheckInSliders';

interface CheckInDrawerProps {
  open: boolean;
  onClose: () => void;
  onSaveAndChat: (summaryText: string) => void;
}

export function CheckInDrawer({ open, onClose, onSaveAndChat }: CheckInDrawerProps) {
  const { sheet, applyOperations } = useSheetStore();
  const flushRef = useRef<(() => void) | null>(null);
  // CS-5: Escape, X and outside-click keep a typed note (one Undo step).
  const closeKeepingNote = () => {
    flushRef.current?.();
    onClose();
  };

  useEscapeClose(open, closeKeepingNote);

  if (!open) return null;

  const cadenceHours = sheet.headerConfig.checkInCadenceHours ?? 4;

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
              src={PAINTED_ART.checkinTavern}
              alt=""
              style={{ width: 30, height: 30, objectFit: 'contain' }}
            />
            <div>
              <strong style={{ color: 'var(--cs-brass)', fontFamily: 'var(--cs-font-display)', fontSize: '1.05rem' }}>
                Check-in
              </strong>
              <div className="cs-muted" style={{ fontSize: '0.78rem' }}>
                Flat +5 XP once per day regardless of numbers
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.8rem' }}>
              <img src={PAINTED_ART.uiTimer} alt="" style={{ width: 16, height: 16, objectFit: 'contain' }} />
              <span className="cs-muted" style={{ fontSize: '0.78rem' }}>Timer</span>
              <select
                className="cs-select"
                aria-label="Check-in reminder cadence"
                value={cadenceHours}
                onChange={(e) =>
                  applyOperations([
                    {
                      type: 'updateHeaderConfig',
                      patch: { checkInCadenceHours: Number(e.target.value) },
                    },
                  ])
                }
              >
                {[1, 2, 4, 6, 8].map((h) => (
                  <option key={h} value={h}>
                    Every {h}h
                  </option>
                ))}
              </select>
            </label>

            <button type="button" className="cs-btn" onClick={closeKeepingNote}>
              Close
            </button>
          </div>
        </div>

        <CheckInSliders onSaved={onClose} onSaveAndChat={onSaveAndChat} flushRef={flushRef} />
      </div>
    </div>
  );
}
