import { useEffect, useRef, useState, type MutableRefObject, type PointerEvent } from 'react';
import { CHECKIN_MEASURES, type MeasureId, type MeasureMeta } from '../../domain/types';
import { answerOf, answeredAt } from '../../domain/checkIn';
import type { KeyIdeaId } from '../../domain/keyIdeas';
import { useSheetStore } from '../../state/useSheetStore';
import { ChatHelp } from '../chat/ChatHelp';
import { ELEMENT_ART, ELEMENT_COLORS, ROLE_ART } from '../format';
import { Explain } from '../welcome/Explain';

const ROLE_IDEA: Record<MeasureMeta['role'], KeyIdeaId> = { Lead: 'lead', DPS: 'dps', Tank: 'tank', Support: 'support' };

/** Keep the position visible even when an offline cache misses the painted icon. */
function CheckInIcon({ src, color }: { src: string; color: string }) {
  const [failed, setFailed] = useState(false);
  if (!failed) return <img src={src} alt="" onError={() => setFailed(true)} />;
  return (
    <span
      aria-hidden="true"
      className="cs-checkin-fallback"
      style={{
        display: 'inline-block', width: 16, height: 16, borderRadius: '50%',
        background: color, border: '2px solid ivory', boxShadow: '0 0 0 2px #211810',
      }}
    />
  );
}

interface CheckInSlidersProps {
  onSaved?: () => void;
  /** CS-5: the drawer calls this on Escape, X or outside-click so a typed note is never lost. */
  flushRef?: MutableRefObject<(() => void) | null>;
}

function clientXToPercent(clientX: number, rect: DOMRect): number {
  if (rect.width <= 0) return 50;
  const pct = ((clientX - rect.left) / rect.width) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

export function CheckInSliders({ onSaved, flushRef }: CheckInSlidersProps) {
  const { sheet, todayIso, recordCheckIn, applyOperations } = useSheetStore();
  const [optionsOpen, setOptionsOpen] = useState(false);
  /** The day this opened. Today moves on at midnight, and help must not vanish while someone is still writing. */
  const [openedOn] = useState(todayIso);
  const [dateIso, setDateIso] = useState(todayIso);
  /** Only what was answered on this day. Anything missing shows as unset and is never saved. */
  const [draft, setDraft] = useState<Partial<Record<MeasureId, number>>>(() => sheet.checkInHistory.find(r => r.date === todayIso)?.measures ?? {});
  const [nothingYet, setNothingYet] = useState(false);
  const [note, setNote] = useState(() => sheet.checkInHistory.find(r => r.date === todayIso)?.note ?? '');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const draggingRef = useRef<{ id: MeasureId; pointerId: number; lastVal: number } | null>(null);

  const reading = sheet.checkInHistory.find((r) => r.date === dateIso);
  const savedNote = reading?.note ?? '';
  /** The day and note the box last matched, so words typed since then survive a sync or another edit. */
  const matched = useRef({ dateIso, note: savedNote });

  useEffect(() => {
    const dayReading = sheet.checkInHistory.find((r) => r.date === dateIso);
    setDraft(dayReading?.measures ?? {});
    setNothingYet(false);
    const stored = dayReading?.note ?? '';
    const last = matched.current;
    matched.current = { dateIso, note: stored };
    setNote((typed) => (last.dateIso !== dateIso || typed.trim() === last.note ? stored : typed));
    setNowMs(Date.now());
  }, [sheet.checkInHistory, todayIso, dateIso]);

  const checkedInToday = sheet.xpLog.some(
    (entry) => entry.sourceType === 'checkin' && entry.date === dateIso,
  );

  const flushNote = () => {
    const trimmed = note.trim();
    // An emptied note is saved as empty: leaving it out would bring the old words back.
    if (trimmed !== savedNote) recordCheckIn({}, trimmed, dateIso);
  };
  if (flushRef) flushRef.current = flushNote;

  const cadenceMs = (sheet.headerConfig.checkInCadenceHours ?? 4) * 3_600_000;

  const isMeasureDue = (id: MeasureId): boolean => {
    const updatedIso = answeredAt(sheet, id);
    if (!updatedIso) return true;
    const ms = new Date(updatedIso).getTime();
    if (!Number.isFinite(ms)) return true;
    return nowMs - ms >= cadenceMs;
  };

  const commitSingleMeasure = (id: MeasureId, val: number) => {
    setNowMs(Date.now());
    const trimmed = note.trim();
    recordCheckIn({ [id]: val }, trimmed !== savedNote ? trimmed : undefined, dateIso);
  };

  // Each slider saves as it is moved, so only the note can still be waiting here.
  const handleSaveNoteAndClose = () => {
    if (!reading && !note.trim()) {
      setNothingYet(true);
      return;
    }
    flushNote();
    onSaved?.();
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
    const answer = draft[meta.id];
    const unset = answer === undefined;
    // An unset handle waits, faded, where it was last left.
    const val = answer ?? answerOf(sheet, meta.id) ?? 50;
    const color = ELEMENT_COLORS[meta.element];
    const handleArt = ELEMENT_ART[meta.element];
    const due = isMeasureDue(meta.id);

    return (
      <div
        key={meta.id}
        className={`cs-juicy-slider is-vitals is-minimal ${due ? 'is-due' : ''} ${unset ? 'is-unset' : ''}`}
      >
        <div className="cs-juicy-head-center">
          <span className="cs-juicy-name">
            <span className="cs-reading-label">{meta.label}</span>
            <CheckInIcon src={ROLE_ART[meta.role]} color={color} />
            <span className="cs-juicy-title" style={{ color }}><Explain idea={ROLE_IDEA[meta.role]}>{meta.role}</Explain></span>
          </span>
          <strong className="cs-juicy-val" style={{ color }}>{unset ? 'Not set' : val}</strong>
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
              setDraft(reading?.measures ?? {}); // a drag cut short was never an answer
            }}
          >
            <div className="cs-juicy-groove is-vitals">
              <div
                className="cs-juicy-fill"
                style={{
                  width: unset ? 0 : `${val}%`,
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
              {!unset && <span className="cs-juicy-pill">{val}</span>}
              <CheckInIcon src={handleArt} color={color} />
            </div>

            <input
              className="cs-juicy-range-a11y"
              type="range"
              min={0}
              max={100}
              value={val}
              aria-label={`${meta.label} (${meta.role}): ${meta.lowLabel} to ${meta.highLabel}`}
              aria-valuetext={unset ? 'Not set' : String(val)}
              onKeyDown={(e) => {
                if (!unset || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                setDraft((prev) => ({ ...prev, [meta.id]: val }));
                commitSingleMeasure(meta.id, val);
              }}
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
      {CHECKIN_MEASURES.some((m) => draft[m.id] === undefined) && (
        <p className="cs-juicy-prompt is-kept">
          Answer any you like.{CHECKIN_MEASURES.some((m) => draft[m.id] === undefined && answerOf(sheet, m.id) != null) ? ' Tap a faded handle for the same as last time.' : ''}
        </p>
      )}
      <div className="cs-checkin-stack">
        {CHECKIN_MEASURES.map(renderSlider)}
      </div>

      <input
        className="cs-input"
        type="text"
        value={note}
        onChange={(e) => { setNote(e.target.value); setNothingYet(false); }}
        placeholder="Optional note"
        aria-label="Check-in note"
        style={{ minWidth: 0, fontSize: '1rem' }}
      />
      {dateIso >= openedOn ? <ChatHelp said={[note]} playerName={sheet.name} /> : null}

      {nothingYet && <p className="cs-juicy-prompt is-kept" role="status">Nothing to save yet. Move a slider or write a note first.</p>}

      {optionsOpen && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem' }}>
          <label>
            Date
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
            />
          </label>
          <label>
            Reminder
            <select
              className="cs-select"
              aria-label="Check-in reminder cadence"
              value={sheet.headerConfig.checkInCadenceHours ?? 4}
              onChange={(e) => applyOperations([{
                type: 'updateHeaderConfig',
                patch: { checkInCadenceHours: Number(e.target.value) },
              }])}
            >
              {[1, 2, 4, 6, 8].map((h) => <option key={h} value={h}>Every {h}h</option>)}
            </select>
          </label>
        </div>
      )}
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
        <button
          type="button"
          className="cs-btn"
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen(!optionsOpen)}
        >
          {dateIso === todayIso ? 'Date & reminder' : dateIso}
        </button>
        <button
          type="button"
          className="cs-btn cs-btn-gold"
          style={{ padding: '0.48rem 1rem', fontWeight: 600 }}
          onClick={handleSaveNoteAndClose}
        >
          {checkedInToday || dateIso !== todayIso ? 'Save Check-in' : 'Save Check-in (+5 XP)'}
        </button>
      </div>
    </div>
  );
}
