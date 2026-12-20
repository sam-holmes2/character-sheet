import { useEffect, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { MEASURE_META, type MeasureId, type MeasureMeta } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { ELEMENT_ART, ELEMENT_COLORS, ROLE_ART } from '../format';

interface CheckInSlidersProps {
  onSaved?: () => void;
  onSaveAndChat?: (summaryText: string) => void;
  /** CS-5: the drawer calls this on Escape, X or outside-click so a typed note is never lost. */
  flushRef?: MutableRefObject<(() => void) | null>;
}

const CHECKIN_MEASURES = MEASURE_META.filter((m) => m.group === 'vitals');

function clientXToPercent(clientX: number, rect: DOMRect): number {
  if (rect.width <= 0) return 50;
  const pct = ((clientX - rect.left) / rect.width) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

export function CheckInSliders({ onSaved, onSaveAndChat, flushRef }: CheckInSlidersProps) {
  const { sheet, todayIso, recordCheckIn } = useSheetStore();
  const [dateIso, setDateIso] = useState(todayIso);
  const [draft, setDraft] = useState<Record<MeasureId, number>>(sheet.checkIn);
  const [note, setNote] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const draggingRef = useRef<{ id: MeasureId; pointerId: number; lastVal: number } | null>(null);

  const reading = sheet.checkInHistory.find((r) => r.date === dateIso);
  const savedNote = reading?.note ?? '';

  useEffect(() => {
    const dayReading = sheet.checkInHistory.find((r) => r.date === dateIso);
    setDraft(dateIso === todayIso ? sheet.checkIn : { ...sheet.checkIn, ...dayReading?.measures });
    setNote(dayReading?.note ?? '');
    setNowMs(Date.now());
  }, [sheet.checkIn, sheet.checkInHistory, todayIso, dateIso]);

  const checkedInToday = sheet.xpLog.some(
    (entry) => entry.sourceType === 'checkin' && entry.date === dateIso,
  );

  const flushNote = () => {
    const trimmed = note.trim();
    if (trimmed !== savedNote) recordCheckIn({}, trimmed || undefined, dateIso);
  };
  if (flushRef) flushRef.current = flushNote;

  const cadenceMs = (sheet.headerConfig.checkInCadenceHours ?? 4) * 3_600_000;

  const isMeasureDue = (id: MeasureId): boolean => {
    const updatedIso = sheet.measureUpdatedAt?.[id] ?? sheet.lastCheckInAt;
    if (!updatedIso) return true;
    const ms = new Date(updatedIso).getTime();
    if (!Number.isFinite(ms)) return true;
    return nowMs - ms >= cadenceMs;
  };

  const commitSingleMeasure = (id: MeasureId, val: number) => {
    setNowMs(Date.now());
    recordCheckIn({ [id]: val }, note.trim() || undefined, dateIso);
  };

  const buildVitalsPatch = (): Partial<Record<MeasureId, number>> => {
    const patch: Partial<Record<MeasureId, number>> = {};
    for (const m of CHECKIN_MEASURES) {
      patch[m.id] = draft[m.id];
    }
    return patch;
  };

  const handleSaveNoteAndClose = () => {
    const trimmed = note.trim();
    if (trimmed !== savedNote || (!checkedInToday && dateIso === todayIso)) {
      recordCheckIn(trimmed !== savedNote ? {} : buildVitalsPatch(), trimmed || undefined, dateIso);
    }
    onSaved?.();
  };

  const handleSaveAndChat = () => {
    const trimmedNote = note.trim();
    recordCheckIn(buildVitalsPatch(), trimmedNote || undefined, dateIso);
    const scores = CHECKIN_MEASURES.map((m) => `${m.label} ${draft[m.id]}`).join(', ');
    const summary = trimmedNote
      ? `Check-in saved (${scores}). Note: ${trimmedNote}`
      : `Check-in saved (${scores}).`;
    onSaveAndChat?.(summary);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>, id: MeasureId) => {
    e.preventDefault();
    const el = e.currentTarget;
    el.setPointerCapture?.(e.pointerId);
    const nextVal = clientXToPercent(e.clientX, el.getBoundingClientRect());
    draggingRef.current = { id, pointerId: e.pointerId, lastVal: nextVal };
    setDraft((prev) => ({ ...prev, [id]: nextVal }));
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>, id: MeasureId) => {
    const active = draggingRef.current;
    if (!active || active.id !== id || active.pointerId !== e.pointerId) return;
    const nextVal = clientXToPercent(e.clientX, e.currentTarget.getBoundingClientRect());
    if (nextVal !== active.lastVal) {
      active.lastVal = nextVal;
      setDraft((prev) => ({ ...prev, [id]: nextVal }));
    }
  };

  const handlePointerUp = (e: PointerEvent<HTMLDivElement>, id: MeasureId) => {
    const active = draggingRef.current;
    if (!active || active.id !== id || active.pointerId !== e.pointerId) return;
    const nextVal = clientXToPercent(e.clientX, e.currentTarget.getBoundingClientRect());
    draggingRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    setDraft((prev) => ({ ...prev, [id]: nextVal }));
    commitSingleMeasure(id, nextVal);
  };

  const renderSlider = (meta: MeasureMeta) => {
    const val = draft[meta.id];
    const color = ELEMENT_COLORS[meta.element];
    const handleArt = ELEMENT_ART[meta.element];
    const due = isMeasureDue(meta.id);

    return (
      <div
        key={meta.id}
        className={`cs-juicy-slider is-vitals is-minimal ${due ? 'is-due' : ''}`}
      >
        <div className="cs-juicy-head-center">
          <span className="cs-juicy-name">
            <img src={ROLE_ART[meta.role]} alt="" />
            <span className="cs-juicy-title" style={{ color }}>{meta.role}</span>
          </span>
          <strong className="cs-juicy-val" style={{ color }}>{val}</strong>
        </div>

        <p className="cs-juicy-prompt">{meta.definition}</p>

        <div className="cs-juicy-anchors cs-juicy-anchors-top">
          <span>{meta.lowLabel}</span>
          <span>{meta.highLabel}</span>
        </div>

        <div className="cs-juicy-track-wrap">
          <div
            className="cs-juicy-rail"
            onPointerDown={(e) => handlePointerDown(e, meta.id)}
            onPointerMove={(e) => handlePointerMove(e, meta.id)}
            onPointerUp={(e) => handlePointerUp(e, meta.id)}
            onPointerCancel={() => {
              draggingRef.current = null;
            }}
          >
            <div className="cs-juicy-groove is-vitals">
              <div
                className="cs-juicy-fill"
                style={{
                  width: `${val}%`,
                  background: `linear-gradient(90deg, ${color}88, ${color})`,
                  boxShadow: `0 0 12px ${color}66`,
                }}
              />
              <div className="cs-juicy-ticks" aria-hidden="true">
                <span className="cs-juicy-tick" style={{ left: '25%' }} />
                <span className="cs-juicy-tick" style={{ left: '50%' }} />
                <span className="cs-juicy-tick" style={{ left: '75%' }} />
              </div>
            </div>

            <div
              className={`cs-juicy-thumb is-borderless is-vitals-handle ${due ? 'is-due' : ''}`}
              style={{ left: `${val}%` }}
              aria-hidden="true"
            >
              <span className="cs-juicy-pill">{val}</span>
              <img src={handleArt} alt="" />
            </div>

            <input
              className="cs-juicy-range-a11y"
              type="range"
              min={0}
              max={100}
              value={val}
              aria-label={`${meta.role}: ${meta.lowLabel} to ${meta.highLabel}`}
              onChange={(e) => {
                const next = Number(e.target.value);
                setDraft((prev) => ({ ...prev, [meta.id]: next }));
                commitSingleMeasure(meta.id, next);
              }}
            />
          </div>
        </div>

        {meta.lowLabel2 && meta.highLabel2 && (
          <div className="cs-juicy-anchors cs-juicy-anchors-bottom">
            <span>{meta.lowLabel2}</span>
            <span>{meta.highLabel2}</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="cs-checkin-stack">
        {CHECKIN_MEASURES.map(renderSlider)}
      </div>

      <div style={{ display: 'flex', gap: '0.45rem', alignItems: 'center' }}>
        <input
          className="cs-input"
          type="text"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder={dateIso === todayIso ? "Optional note for today's check-in..." : 'Optional note for this day...'}
          aria-label="Check-in note"
          style={{ flex: '1 1 auto' }}
        />
        <input
          className="cs-input"
          type="date"
          value={dateIso}
          max={todayIso}
          onChange={(e) => {
            const next = e.target.value;
            if (!next || next > todayIso) return;
            flushNote();
            setDateIso(next);
          }}
          aria-label="Check-in date"
          style={{ flex: '0 0 auto', width: 'auto' }}
        />
      </div>

      <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap', alignItems: 'center' }}>
        <span className="cs-muted csm-hint" style={{ fontSize: '0.78rem', flex: '1 1 200px' }}>
          Measures update live on click or drag.
        </span>

        {onSaveAndChat && (
          <button
            type="button"
            className="cs-btn"
            style={{ padding: '0.48rem 0.85rem' }}
            onClick={handleSaveAndChat}
          >
            Discuss in Chat
          </button>
        )}

        <button
          type="button"
          className="cs-btn cs-btn-gold"
          style={{ padding: '0.48rem 1rem', fontWeight: 600 }}
          onClick={handleSaveNoteAndClose}
        >
          {checkedInToday ? 'Save Check-in' : 'Save Check-in (+5 XP)'}
        </button>
      </div>
    </div>
  );
}
