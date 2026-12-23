import { PlainError, plainWords } from '../../domain/plainError';
import { useEffect, useState, type ChangeEvent } from 'react';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { QUICKSTART_PROMPT, readQuickstartReply } from '../../domain/quickstart';
import { savePastedChat } from '../../adapters/chatLog';
import { useSheetStore } from '../../state/useSheetStore';
import { wantAiChat } from '../chat/SheetChat';
import { getAllyArt } from '../../assets/allyArt';
import { resolveEnemyArt, resolveSkillArt } from '../format';
import './quickstart.css';

/** Kept across restarts: the phone may close this app while the player is in their AI app. */
const OPEN_KEY = 'cs-quickstart-open-v1';
/** Fired by "Open the quickstart" in Settings; the phone shell also moves to the Sheet tab. */
export const OPEN_QUICKSTART_EVENT = 'cs:open-quickstart';

function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function writeOpen(next: boolean): void {
  try {
    if (next) localStorage.setItem(OPEN_KEY, '1');
    else localStorage.removeItem(OPEN_KEY);
  } catch {
    /* storage unavailable: the card just closes with the app */
  }
}

/** Reopens the quickstart from anywhere; it reads the saved flag if the Sheet tab is not showing yet. */
export function openQuickstart(): void {
  writeOpen(true);
  window.dispatchEvent(new Event(OPEN_QUICKSTART_EVENT));
}

/** What the sheet is for, in the player's own art: resolved through the shared art lists, never fixed files. */
const CAST = [
  { label: 'Skills', text: 'strengths you grow', art: () => resolveSkillArt('bard', 1), colour: '#b98cff' },
  { label: 'Enemies', text: 'habits that trip you up', art: () => resolveEnemyArt('dragon', 2), colour: '#f0806a' },
  { label: 'Allies', text: 'who helps you', art: () => getAllyArt('DogGolden') ?? '', colour: '#7ee39f' },
];

function Banner({ title }: { title: string }) {
  return (
    <div className="cs-quickstart-banner">
      <h2>{title}</h2>
    </div>
  );
}

/** CS-164: a new blank sheet asks for a name, then offers an interview that fills it in. */
export function Quickstart({ onOpenChat }: { onOpenChat: () => void }) {
  const { loading, sheet, importJson, notify, resetToStarter } = useSheetStore();
  const [open, setOpen] = useState(readOpen);
  const [name, setName] = useState('');
  const [reply, setReply] = useState('');
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [otherApp, setOtherApp] = useState(false);

  const keepOpen = (next: boolean) => {
    setOpen(next);
    writeOpen(next);
  };

  useEffect(() => {
    const onOpen = () => {
      setReply('');
      setError(null);
      keepOpen(true);
    };
    window.addEventListener(OPEN_QUICKSTART_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_QUICKSTART_EVENT, onOpen);
  }, []);

  const talk = () => {
    keepOpen(false);
    wantAiChat(true);
    onOpenChat();
  };

  const begin = (withChat: boolean) => {
    const chosen = name.trim();
    if (chosen) {
      importJson({ ...sheet, name: chosen });
      notify(`Welcome, ${chosen}.`);
    }
    if (withChat) talk();
    else keepOpen(false);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(QUICKSTART_PROMPT);
      setCopied('yes');
    } catch {
      setCopied('failed');
    }
  };

  const load = (read: () => unknown, words?: string) => {
    setError(null);
    try {
      const doc = read();
      const onlyNamed = isUntouchedBlankSheet({ ...sheet, name: 'Adventurer' });
      if (!onlyNamed && !window.confirm('Replace what is on your sheet now? The sheet you have now is kept in Settings, Restore.')) return;
      importJson(doc);
      if (words) void savePastedChat(words).catch(() => notify('Your sheet is filled in, but the pasted answer could not be kept in Past chats.'));
      keepOpen(false);
    } catch (err) {
      setError(plainWords(err, 'That could not be read. Your sheet has not changed. Copy all of it again and paste it here.'));
    }
  };

  const loadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    load(() => {
      try {
        return JSON.parse(text) as unknown;
      } catch {
        throw new PlainError('That is not a Character Sheet file, or it is damaged. Your sheet has not changed. Choose a backup, which ends in .json.');
      }
    });
  };
  const filePicker = (
    <label className="cs-quickstart-file">
      Or import a sheet file
      <input type="file" accept=".json,application/json" onChange={(e) => void loadFile(e)} />
    </label>
  );
  const problem = error ? <p role="alert">{error}</p> : null;

  // Until the saved sheet has loaded, a blank one is only a placeholder.
  if (loading) return null;
  if (open) {
    return (
      <section className="cs-quickstart" aria-label="Quickstart">
        <Banner title="Let me get to know you" />
        <div className="cs-quickstart-body">
        <p>I ask one easy question at a time. You choose what goes on your sheet.</p>
        <div className="cs-quickstart-actions">
          <button type="button" className="cs-btn cs-btn-gold is-wide" onClick={talk}>
            Talk with me here
          </button>
          <button type="button" className="cs-btn" onClick={() => keepOpen(false)}>
            Not now
          </button>
          <button type="button" className="cs-btn" aria-expanded={otherApp} onClick={() => setOtherApp(!otherApp)}>
            Use another AI app
          </button>
        </div>
        {otherApp ? (
          <>
        <ol className="cs-quickstart-steps">
          <li>Paste my interview into an AI app you use.</li>
          <li>Answer it, and skip anything you like.</li>
          <li>Paste the sheet it writes below.</li>
        </ol>
        <p>Your answers go to the company behind that AI app, so share only what you are happy to.</p>
        <button type="button" className="cs-btn cs-btn-gold is-wide" style={{ marginBottom: '0.8rem' }} onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy my interview'}
        </button>
        {copied === 'failed' ? (
          <label className="cs-quickstart-field">
            Copying was blocked. Select all of this and copy it.
            <textarea readOnly rows={4} value={QUICKSTART_PROMPT} onFocus={(e) => e.target.select()} />
          </label>
        ) : null}
        <label className="cs-quickstart-field">
          Paste your finished sheet
          <textarea rows={4} value={reply} onChange={(e) => setReply(e.target.value)} />
        </label>
            <div className="cs-quickstart-actions">
              <button type="button" className="cs-btn cs-btn-gold" disabled={!reply.trim()} onClick={() => load(() => readQuickstartReply(reply), reply)}>
                Fill in my sheet
              </button>
            </div>
          </>
        ) : null}
        {problem}
        {filePicker}
        </div>
      </section>
    );
  }

  if (!isUntouchedBlankSheet(sheet)) return null;
  return (
    <section className="cs-quickstart" aria-label="Start your sheet">
      <Banner title="Hello, I’m your sheet" />
      <div className="cs-quickstart-body">
      <p>I turn real life into a game. Your goals become quests.</p>
      <ul className="cs-quickstart-cast">
        {CAST.map((c) => (
          <li key={c.label}>
            <img src={c.art()} alt="" />
            <strong style={{ color: c.colour }}>{c.label}</strong>
            {c.text}
          </li>
        ))}
      </ul>
      <label className="cs-quickstart-field">
        Your name or a nickname
        <input value={name} maxLength={40} autoComplete="off" onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="cs-quickstart-actions">
        <button type="button" className="cs-btn cs-btn-gold is-wide" onClick={() => begin(true)}>
          Let my sheet interview me
        </button>
        <button type="button" className="cs-btn" disabled={!name.trim()} onClick={() => begin(false)}>
          Start blank
        </button>
        <button type="button" className="cs-btn" onClick={resetToStarter}>
          Try Steve demo
        </button>
      </div>
      {filePicker}
      {problem}
      </div>
    </section>
  );
}
