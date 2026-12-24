import { PlainError, plainWords } from '../../domain/plainError';
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { isUntouchedBlankSheet } from '../../domain/blankSheet';
import { QUICKSTART_PROMPT, readQuickstartReply } from '../../domain/quickstart';
import { questSaid } from '../components/QuestSaid';
import { EMPTY_DRAFT, readDraft, starterSheet, type StarterDraft } from '../../domain/starter';
import { savePastedChat } from '../../adapters/chatLog';
import { changeFeedbackMark } from '../../adapters/feedbackMark';
import { useSheetStore } from '../../state/useSheetStore';
import { driveSyncOffered } from '../../platform';
import { wantAiChat } from '../chat/SheetChat';
import { useIsPhone } from '../mobile/useIsPhone';
import { FirstStepsPhone, FirstStepsWeb } from './FirstSteps';
import { showPhoneTab } from './phoneTab';
import './quickstart.css';

/** Kept across restarts: the phone may close this app while the player is in their AI app. */
const OPEN_KEY = 'cs-quickstart-open-v1';
/** What has been typed or picked so far, so closing the app half way loses nothing. */
const DRAFT_KEY = 'cs-first-steps-v1';
/** The set-up card hides the bars that hold Settings, so it has its own way in. WelcomeTour, always on the page, opens it. */
export const OPEN_SETTINGS_EVENT = 'cs:open-settings';
/** Fired by the welcome's main button: the guided chat, over a new blank sheet. */
const BEGIN_QUICKSTART_EVENT = 'cs:begin-quickstart';
/** Remembered until the first steps take it: the phone's screen can still be loading when the welcome is tapped. */
let beginWanted = false;
export function beginQuickstartChat(): void {
  beginWanted = true;
  window.dispatchEvent(new Event(BEGIN_QUICKSTART_EVENT));
}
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

/** Kept while the sheet is still blank, so the first steps stay away once turned down. */
const SKIPPED_KEY = 'cs-first-steps-skipped-v1';

function readSkipped(): boolean {
  try {
    return localStorage.getItem(SKIPPED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeSkipped(next: boolean): void {
  try {
    if (next) localStorage.setItem(SKIPPED_KEY, '1');
    else localStorage.removeItem(SKIPPED_KEY);
  } catch {
    /* storage unavailable: the first steps come back next time */
  }
}

function loadDraft(): StarterDraft {
  try {
    return readDraft(localStorage.getItem(DRAFT_KEY));
  } catch {
    return EMPTY_DRAFT;
  }
}

function keepDraft(draft: StarterDraft | null): void {
  try {
    if (draft) localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else localStorage.removeItem(DRAFT_KEY);
  } catch {
    /* storage unavailable: the draft lasts until the app closes */
  }
}

/** Reopens the quickstart from anywhere; it reads the saved flag if the Sheet tab is not showing yet. */
export function openQuickstart(): void {
  writeSkipped(false);
  writeOpen(true);
  window.dispatchEvent(new Event(OPEN_QUICKSTART_EVENT));
}

function Banner({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="cs-quickstart-banner">
      <h2>{title}</h2>
      {children}
    </div>
  );
}

/** CS-164: a new blank sheet is set up by picking a first Quest, skill and enemy, or by Quickstart (a guided chat), a file or nothing at all. */
export function Quickstart({ onOpenChat }: { onOpenChat: () => void }) {
  const { loading, sheet, importJson, notify, resetToStarter, storageDurability, todayIso } = useSheetStore();
  const phone = useIsPhone();
  const blank = isUntouchedBlankSheet(sheet);
  const panel = useRef<HTMLElement>(null);
  const [draft, setDraft] = useState(loadDraft);
  const [open, setOpen] = useState(readOpen);
  const [reply, setReply] = useState('');
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [otherApp, setOtherApp] = useState(false);
  const [skipped, setSkipped] = useState(readSkipped);

  const keepOpen = (next: boolean) => {
    setOpen(next);
    writeOpen(next);
  };

  useEffect(() => {
    const onOpen = () => {
      setReply('');
      setError(null);
      setSkipped(false);
      // A blank sheet starts from the first steps, which lead to everything the panel has.
      keepOpen(!blank);
      requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'center' }));
    };
    window.addEventListener(OPEN_QUICKSTART_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_QUICKSTART_EVENT, onOpen);
  }, [blank]);

  // Once something is on the sheet, a later fresh start gets the first steps again.
  useEffect(() => {
    if (loading || blank) return;
    setSkipped(false);
    writeSkipped(false);
  }, [loading, blank]);

  const talk = () => {
    keepOpen(false);
    wantAiChat(true);
    onOpenChat();
  };

  const talkRef = useRef(talk);
  talkRef.current = talk;
  useEffect(() => {
    const onBegin = () => {
      if (!beginWanted) return;
      beginWanted = false;
      talkRef.current();
    };
    onBegin();
    window.addEventListener(BEGIN_QUICKSTART_EVENT, onBegin);
    return () => window.removeEventListener(BEGIN_QUICKSTART_EVENT, onBegin);
  }, []);

  const change = (patch: Partial<StarterDraft>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    keepDraft(next);
  };

  /** Everything picked so far goes on the sheet, whichever way they carry on, so nothing typed is lost. */
  const begin = (then: 'sheet' | 'chat') => {
    const next = starterSheet(sheet, draft, todayIso, new Date(), questSaid(draft.quest, draft.asTyped, todayIso));
    if (!isUntouchedBlankSheet(next)) {
      importJson(next);
      changeFeedbackMark((m) => ({ ...m, setUpOn: todayIso }));
      // A phone opens on the new Quest, ready to tick. The web already has it in sight.
      const shown = then === 'sheet' && next.quests.length > 0 && showPhoneTab('quests');
      const hello = next.name === sheet.name ? '' : `Welcome, ${next.name}. `;
      notify(hello + (shown ? 'Your first Quest is ready to tick.' : next.quests.length ? 'Your first Quest is in Quests.' : 'Your sheet is ready.'));
    } else if (then === 'sheet') {
      setSkipped(true);
      writeSkipped(true);
      notify('Your sheet is blank. To set it up later, open Settings, then Start again.');
    }
    // The answers stay in this component, so Undo straight after brings them back too.
    keepDraft(null);
    if (then === 'chat') talk();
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
      keepDraft(null);
      if (words) void savePastedChat(words).catch(() => notify('Your sheet is filled in, but the pasted answer could not be kept in Past chats.', true));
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
      Restore a backup
      <input type="file" accept=".json,application/json" onChange={(e) => void loadFile(e)} />
    </label>
  );
  const problem = error ? <p role="alert">{error}</p> : null;

  // Until the saved sheet has loaded, a blank one is only a placeholder.
  if (loading) return null;
  if (open) {
    return (
      <section ref={panel} className={`cs-quickstart ${phone ? '' : 'is-web'}`} aria-label="Quickstart">
        <Banner title="Let me get to know you" />
        <div className="cs-quickstart-body">
        <p>I ask one easy question at a time. You choose what goes on your sheet.</p>
        <div className="cs-quickstart-actions">
          <button type="button" className="cs-btn cs-btn-gold is-wide" onClick={talk}>
            Begin Quickstart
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
          <li>Paste my questions into an AI app you use.</li>
          <li>Answer it, and skip anything you like.</li>
          <li>Paste the sheet it writes below.</li>
        </ol>
        <p>Your answers go to the company behind that AI app, so share only what you are happy to.</p>
        <button type="button" className="cs-btn cs-btn-gold is-wide" style={{ marginBottom: '0.8rem' }} onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy my questions'}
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

  if (skipped || !blank) return null;
  const Steps = phone ? FirstStepsPhone : FirstStepsWeb;
  const hadOne = (
    <div className="cs-first-links is-back">
      <strong>Had a sheet before?</strong>
      {filePicker}
      <button type="button" onClick={() => window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT))}>
        {driveSyncOffered() ? 'Sync settings' : 'Settings'}
      </button>
    </div>
  );
  return (
    <section ref={panel} className={`cs-quickstart is-first ${phone ? '' : 'is-web'}`} aria-label="Start your sheet">
      <Banner title="Let’s fill me in">{phone ? null : hadOne}</Banner>
      <div className="cs-quickstart-body">
        <Steps
          draft={draft}
          onChange={change}
          onFinish={() => begin('sheet')}
          otherWays={
            <div className="cs-first-ways">
              <button type="button" className="cs-btn is-wide" onClick={() => begin('chat')}>
                Begin Quickstart
              </button>
              <p>A guided chat. Needs an AI key.</p>
              <div className="cs-first-links">
                <button type="button" onClick={() => begin('sheet')}>Start blank</button>
                <button type="button" onClick={() => { setOtherApp(true); keepOpen(true); }}>Use another AI app</button>
                <button type="button" onClick={resetToStarter}>See Steve’s example</button>
              </div>
              {phone ? hadOne : null}
              {storageDurability === 'device' ? <p>Saved on this device.</p> : null}
            </div>
          }
        />
        {problem}
      </div>
    </section>
  );
}
