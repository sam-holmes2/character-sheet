import { useEffect, useRef, useState } from 'react';
import { App as NativeApp } from '@capacitor/app';
import { changeFeedbackMark, donatePage, FEEDBACK_MARK_EVENT, OPEN_FEEDBACK_EVENT, readFeedbackMark, sendFeedback, whatsNewPage } from '../../adapters/feedbackMark';
import { isHardDay } from '../../domain/backupReminder';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { asked, cardUp, isWin, lineFor, mayAsk, mayThank, opened, thanked, thanksUp } from '../../domain/feedbackAsk';
import { isExampleSheet } from '../../domain/exampleSheet';
import { isNativeApp } from '../../platform';
import { useSheetStore } from '../../state/useSheetStore';
import './feedbackAsk.css';

/** Always there, showing nothing: notes the days the app is used, updates and wins. */
export function FeedbackWatch() {
  const { sheet, loading, todayIso } = useSheetStore();
  const own = !loading && !isExampleSheet(sheet) && !isUntouchedBlankSheet(sheet);
  const before = useRef(sheet);

  useEffect(() => {
    if (!own) return;
    let gone = false;
    const version = isNativeApp() ? NativeApp.getInfo().then((i) => i.version, () => undefined) : Promise.resolve(undefined);
    void version.then((v) => { if (!gone) changeFeedbackMark((m) => opened(m, todayIso, v)); });
    return () => { gone = true; };
  }, [own, todayIso]);

  useEffect(() => {
    const was = before.current;
    before.current = sheet;
    if (own && isWin(was, sheet, todayIso)) changeFeedbackMark((m) => ({ ...m, wonMs: Date.now(), ...(sheet.level > was.level ? { levelMs: Date.now() } : {}) }));
  }, [own, sheet, todayIso]);
  return null;
}

function useMark() {
  const [mark, setMark] = useState(readFeedbackMark);
  useEffect(() => {
    const look = () => setMark(readFeedbackMark());
    window.addEventListener(FEEDBACK_MARK_EVENT, look);
    return () => window.removeEventListener(FEEDBACK_MARK_EVENT, look);
  }, []);
  return mark;
}

export function TellMaker({ className, onSent }: { className?: string; onSent?: () => void }) {
  const open = () => { window.dispatchEvent(new Event(OPEN_FEEDBACK_EVENT)); onSent?.(); };
  return <button type="button" className={className} onClick={open}>Tell the maker</button>;
}

/** One small line on the day of setting up or of an update. */
export function FeedbackLine() {
  const { sheet, todayIso } = useSheetStore();
  const mark = useMark();
  const now = new Date();
  const kind = isExampleSheet(sheet) ? null : lineFor(mark, isHardDay(sheet, now), todayIso, now);
  // Nobody is invited to write while there is nowhere private to send it.
  if (!kind || (kind === 'setup' && !sendFeedback)) return null;
  const close = () => changeFeedbackMark((m) => ({ ...m, lineClosedOn: todayIso }));
  return (
    <p className="cs-feedback-line">
      <span>
        {kind === 'setup' ? 'Anything confusing? ' : <>I’ve been updated. <a href={whatsNewPage(mark.version ?? '')} target="_blank" rel="noopener noreferrer">See what’s new</a>.{sendFeedback ? ' Something wrong? ' : null}</>}
        {sendFeedback ? <TellMaker className="cs-feedback-link" onSent={close} /> : null}
      </span>
      <button type="button" aria-label="Close" onClick={close}>×</button>
    </p>
  );
}

function DonateCard({ page }: { page: string }) {
  const answer = (stop = false) => changeFeedbackMark((m) => ({ ...m, thanksOpen: false, ...(stop ? { thanksStopped: true } : {}) }));
  return (
    <section className="cs-backup-nudge" aria-label="Support the maker">
      <strong>Am I helping?</strong>
      <p>I’m free, and one person makes me. If you’d like to, you can leave a small tip. Nothing changes if you don’t.</p>
      <div>
        <a className="cs-btn cs-btn-gold" href={page} target="_blank" rel="noopener noreferrer" onClick={() => answer()}>Leave a tip on Ko-fi</a>
        <button type="button" className="cs-btn" onClick={() => answer()}>Not now</button>
        <button type="button" className="cs-btn" onClick={() => answer(true)}>Don’t ask again</button>
      </div>
    </section>
  );
}

/** Home only: a card just after a win, from the third day of use. */
export function FeedbackAsk() {
  const { sheet } = useSheetStore();
  const mark = useMark();
  const now = new Date();
  const hard = isHardDay(sheet, now);
  const due = sendFeedback !== null && !isExampleSheet(sheet) && mayAsk(mark, hard, now);
  const donate = isExampleSheet(sheet) ? null : donatePage();
  const thanksDue = !due && donate !== null && mayThank(mark, hard, now);
  useEffect(() => {
    if (due) changeFeedbackMark((m) => asked(m, Date.now()));
    else if (thanksDue) changeFeedbackMark((m) => thanked(m, Date.now()));
  }, [due, thanksDue]);
  if (donate && thanksUp(mark, hard, now)) return <DonateCard page={donate} />;
  if (!sendFeedback || isExampleSheet(sheet) || !cardUp(mark, hard, now)) return <FeedbackLine />;
  const answer = (stop = false) => changeFeedbackMark((m) => ({ ...m, open: false, ...(stop ? { stopped: true } : {}) }));
  return (
    <section className="cs-backup-nudge" aria-label="Feedback">
      <strong>How am I doing?</strong>
      <p>Tell my maker what helps and what gets in your way.</p>
      <div>
        <TellMaker className="cs-btn cs-btn-gold" onSent={() => answer()} />
        <button type="button" className="cs-btn" onClick={() => answer()}>Not now</button>
        <button type="button" className="cs-btn" onClick={() => answer(true)}>Don’t ask again</button>
      </div>
    </section>
  );
}
