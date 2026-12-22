import { useState } from 'react';
import { feedbackDraft, writeFeedback, type FeedbackDraft, type Rating } from '../../domain/cardFeedback';
import { GrowingTextarea } from '../components/GrowingTextarea';

interface Props {
  id: string;
  busy: boolean;
  questionVersion?: string;
  onDraft: () => void;
  onEditing: (active: boolean) => void;
  onDraftError: (failed: boolean) => void;
  onSend: () => void;
}

// The parent owns navigation and the busy state. Mount only for a visible question.
export function CardFeedback(props: Props) {
  return <FeedbackForm key={props.id} {...props} />;
}

function FeedbackForm({ id, busy, questionVersion, onDraft, onEditing, onDraftError, onSend }: Props) {
  const [initial] = useState(() => {
    try { return feedbackDraft(id); } catch { return null; }
  });
  const [draft, setDraft] = useState<FeedbackDraft>(initial ?? { text: '' });
  const [open, setOpen] = useState(Boolean(draft.text || draft.rating));
  const [error, setError] = useState(false);
  if (!initial) return <p role="alert">Couldn’t open this feedback draft.</p>;
  const update = (value: FeedbackDraft) => {
    setDraft(value);
    try {
      writeFeedback(id, { ...value, questionVersion });
      onDraft();
      onDraftError(false);
      setError(false);
      return true;
    } catch {
      onDraftError(true);
      setError(true);
      return false;
    }
  };
  const rate = (rating: Rating) => {
    if (!busy && update({ ...draft, rating })) onSend();
  };
  return (
    <div role="group" aria-label="Feedback on this question" style={{ gridColumn: '1 / -1', minWidth: 0 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <button type="button" className="cs-card-quiet" style={{ minWidth: 44, minHeight: 44 }} disabled={busy} aria-expanded={open}
          onClick={() => setOpen(!open)}>Feedback</button>
        <button type="button" className="cs-card-quiet" style={{ minWidth: 44, minHeight: 44 }} disabled={busy}
          aria-label="Helpful question" onClick={() => rate('up')}>👍</button>
        <button type="button" className="cs-card-quiet" style={{ minWidth: 44, minHeight: 44 }} disabled={busy}
          aria-label="Unhelpful question" onClick={() => rate('down')}>👎</button>
      </div>
      {open && <>
        <p>Send feedback alone or include it when you answer.</p>
        <div className="cs-card-own">
          <GrowingTextarea className="cs-card-text" disabled={busy} value={draft.text}
            aria-label="Feedback about the question" placeholder="What would make this more useful?"
            onFocus={() => onEditing(true)}
            onBlur={() => onEditing(Boolean(draft.text.trim()))}
            onChange={(e) => update({ ...draft, text: e.target.value })} />
          <button type="button" className="cs-btn" disabled={busy || error || (!draft.text.trim() && !draft.rating)}
            onClick={onSend}>Send feedback only{draft.rating ? (draft.rating === 'up' ? ' 👍' : ' 👎') : ''}</button>
        </div>
      </>}
      {error && <p role="alert">Couldn’t save this draft. Keep it open and try editing again.</p>}
    </div>
  );
}
