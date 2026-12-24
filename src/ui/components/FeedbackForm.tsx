import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { FEEDBACK_PAGE, InboxFull, OPEN_FEEDBACK_EVENT, sendFeedback, type FeedbackNote } from '../../adapters/feedbackMark';
import { cleanPicture } from '../../adapters/cleanPicture';
import { useSheetStore } from '../../state/useSheetStore';
import { ChatHelp } from '../chat/ChatHelp';
import { GrowingTextarea } from './GrowingTextarea';
import { ItemDialog, ItemHead } from './ItemPage';
import './feedbackAsk.css';

const EMPTY: FeedbackNote = { words: '', contact: '' };

/**
 * Always there, showing nothing until asked for. Nothing leaves the device from here except through
 * sendFeedback, after the person has seen all of it. Closing keeps what they wrote until the app closes, and a note
 * that is on its way stays locked until it lands or fails, so it cannot change under them or go twice.
 */
export function FeedbackForm() {
  const { sheet } = useSheetStore();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(EMPTY);
  const [review, setReview] = useState(false);
  const [state, setState] = useState<'' | 'reading' | 'sending' | 'sent' | 'copied'>('');
  const [problem, setProblem] = useState('');
  /** Which picture is being opened. Closing the form gives up on it, so it cannot turn up on a note already on its way. */
  const opening = useRef(0);
  const [full, setFull] = useState(false);
  /** Sending clears the note, and help must not go with it. */
  const [sentWords, setSentWords] = useState('');

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener(OPEN_FEEDBACK_EVENT, show);
    return () => window.removeEventListener(OPEN_FEEDBACK_EVENT, show);
  }, []);
  if (!open) return null;

  const close = () => {
    setOpen(false);
    opening.current += 1;
    if (state === 'sending') return;
    setReview(false);
    setState('');
    setProblem('');
    setFull(false);
    setSentWords('');
  };
  const change = (patch: Partial<FeedbackNote>) => setNote((was) => ({ ...was, ...patch }));
  const words = note.words.trim();
  const contact = note.contact.trim();

  const addPicture = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setProblem('');
    setState('reading');
    const mine = opening.current += 1;
    try {
      const picture = await cleanPicture(file);
      if (mine !== opening.current) return;
      change({ picture });
    } catch {
      if (mine !== opening.current) return;
      setProblem('That picture could not be opened. Try another one, or carry on without it.');
    }
    setState('');
  };

  const send = async () => {
    if (!sendFeedback) return;
    setProblem('');
    setFull(false);
    setState('sending');
    try {
      await sendFeedback({ words, contact, picture: note.picture });
      setSentWords(words);
      setNote(EMPTY);
      setState('sent');
    } catch (err) {
      setState('');
      setFull(err instanceof InboxFull);
      setProblem(err instanceof InboxFull
        ? 'It was not sent. The maker’s page can’t take any more right now. Copy your words to keep them for another day.'
        : 'It was not sent. Your words are still here, so you can try again.');
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(words);
      setState('copied');
    } catch {
      setProblem('Copying did not work. Press and hold your words above to copy them.');
    }
  };

  const copyButton = <button type="button" className="cs-btn cs-btn-gold" disabled={!words} onClick={() => void copy()}>{state === 'copied' ? 'Copied' : 'Copy my words'}</button>;
  const box = (
    <label>
      What helps, and what gets in your way?
      <GrowingTextarea aria-label="Your feedback" value={note.words} maxLength={4000} onChange={(e) => { change({ words: e.target.value }); if (state === 'copied') setState(''); }} />
    </label>
  );

  return (
    <ItemDialog label="Alpha feedback" onClose={close}>
      <ItemHead onClose={close}>Alpha feedback</ItemHead>
      <ChatHelp said={[note.words, sentWords]} playerName={sheet.name} />
      {state === 'sent' ? <p role="status">Sent. Thank you.</p> : !sendFeedback ? (
        <div className="cs-feedback-form">
          <p>
            Sending from here isn’t ready yet. You can write it here, copy it, and post it on
            the <a href={FEEDBACK_PAGE} target="_blank" rel="noopener noreferrer">app’s feedback page</a>. <strong>Anyone can read that page</strong>, and it needs a GitHub account.
          </p>
          {box}
          {problem ? <p role="alert">{problem}</p> : null}
          <div className="cs-feedback-actions">
            {copyButton}
          </div>
        </div>
      ) : review ? (
        <div className="cs-feedback-form">
          <p>This is everything that would go. Your sheet, chats and name are not added.</p>
          <dl>
            <dt>Your words</dt>
            <dd className="cs-feedback-words">{words}</dd>
            <dt>Screenshot</dt>
            <dd>{note.picture ? <img src={note.picture} alt="The screenshot you added" /> : 'None'}</dd>
            <dt>How to reach you</dt>
            <dd>{contact || 'Not given'}</dd>
          </dl>
          {problem ? <p role="alert">{problem}</p> : null}
          <div className="cs-feedback-actions">
            <button type="button" className="cs-btn" disabled={state === 'sending'} onClick={() => { setReview(false); setProblem(''); setFull(false); }}>Change it</button>
            {full ? copyButton : <button type="button" className="cs-btn cs-btn-gold" disabled={state === 'sending'} onClick={() => void send()}>{state === 'sending' ? 'Sending' : 'Send'}</button>}
          </div>
        </div>
      ) : (
        <div className="cs-feedback-form">
          {box}
          <fieldset>
            <legend>Screenshot (optional)</legend>
            <p><strong>A screenshot shows everything on it</strong>, such as names, chats, health or money. Check it first. You never have to add one.</p>
            {note.picture ? (
              <>
                <img src={note.picture} alt="The screenshot you added" />
                <button type="button" className="cs-btn" onClick={() => change({ picture: undefined })}>Remove screenshot</button>
              </>
            ) : (
              <label className="cs-btn cs-feedback-file">
                {state === 'reading' ? 'Opening' : 'Add a screenshot'}
                <input type="file" accept="image/*" onChange={(e) => void addPicture(e)} />
              </label>
            )}
          </fieldset>
          <label>
            How to reach you (optional)
            <input type="text" value={note.contact} maxLength={200} autoComplete="off" onChange={(e) => change({ contact: e.target.value })} />
            <small>Only if you’d like a reply. Leave it empty and your name isn’t sent.</small>
          </label>
          {problem ? <p role="alert">{problem}</p> : null}
          <p>Nothing is sent yet. You’ll see all of it first.</p>
          <div className="cs-feedback-actions">
            <button type="button" className="cs-btn cs-btn-gold" disabled={!words || state === 'reading'} onClick={() => setReview(true)}>See what would go</button>
          </div>
        </div>
      )}
    </ItemDialog>
  );
}
