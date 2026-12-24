import { useState } from 'react';
import { checkGeminiKey, GeminiError, GEMINI_KEY_PAGE, GEMINI_TERMS_PAGE } from '../../adapters/gemini';

/** What Google does with what is sent. Settings says it too, for someone who already has a key. */
export const GOOGLE_USE = {
  free: 'With a free key, Google may use them to improve its products, and people there may read them. It says it does not in the UK, EEA and Switzerland. Leave out anything you would hate to share.',
  paid: 'With a paid key, Google says it does not use them to improve its products, but keeps them for a limited time to check for misuse.',
};

/** CS-164: connects the player's own Gemini key: a free one first, a paid or shared one beside it. */
export function KeySetup({ onReady, onSkip, onQuickPicks }: { onReady: (key: string) => Promise<void>; onSkip: () => void; onQuickPicks?: () => void }) {
  const [kind, setKind] = useState<'free' | 'paid'>('free');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const check = async () => {
    setBusy(true);
    setProblem('');
    try {
      const clean = key.replace(/\s+/g, '');
      await checkGeminiKey(clean);
      await onReady(clean);
    } catch (err) {
      setProblem(err instanceof GeminiError ? err.message : 'That did not work, and your key is not saved yet. Try again.');
      setBusy(false);
    }
  };

  return (
    <section className="cs-key-setup" aria-label="Set up chat">
      <p>I think with Google’s Gemini, so I need a key from Google. It works like a password, and you only do this once.</p>
      {onQuickPicks ? <button type="button" className="cs-btn cs-key-none" onClick={onQuickPicks}>No key? Use quick picks</button> : null}
      <div className="cs-key-kinds" role="group" aria-label="Which key">
        <button type="button" className={`cs-btn ${kind === 'free' ? 'cs-btn-gold' : ''}`} aria-pressed={kind === 'free'} onClick={() => setKind('free')}>
          Free key
        </button>
        <button type="button" className={`cs-btn ${kind === 'paid' ? 'cs-btn-gold' : ''}`} aria-pressed={kind === 'paid'} onClick={() => setKind('paid')}>
          Paid or shared key
        </button>
      </div>
      {kind === 'free' ? (
        <>
          <a className="cs-btn cs-btn-gold cs-key-get" href={GEMINI_KEY_PAGE} target="_blank" rel="noopener noreferrer">Get my free key from Google</a>
          <ol>
            <li>Sign in with your Google account.</li>
            <li>Copy your key. If there isn’t one, tap <strong>Create API key</strong> first.</li>
            <li>Come back here and paste it.</li>
          </ol>
        </>
      ) : (
        <>
          <p>
            Use a key from an account with billing on, from <a href={GEMINI_KEY_PAGE} target="_blank" rel="noopener noreferrer">Google’s key page</a>. Google charges that account for what you use.
          </p>
          <p>
            If it is someone else’s key, they can see how much it is used. I ask Google to keep your chats out of their logs, and never send anyone else’s sheet or chats.
          </p>
        </>
      )}
      <label className="cs-quickstart-field">
        Paste your key
        <input type="password" value={key} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} />
      </label>
      {problem ? <p role="alert" className="cs-card-error">{problem}</p> : null}
      <div className="cs-key-note">
        <strong>Before you start</strong>
        <p>Your messages, sheet, my notes about you, summaries of past chats and any matching journal or Check-in notes go to Google each time we talk. Skills, enemies and Quests marked sensitive are left out, but anything you type here is sent.</p>
        <p>
          {kind === 'free'
            ? GOOGLE_USE.free
            : GOOGLE_USE.paid}
        </p>
        <p>
          Google’s rules: you must be 18 or over, and keys are for professional or business use.
          {kind === 'free' ? ' In the UK, EEA and Switzerland they ask for a paid key, so a free one may not meet them.' : ''}{' '}
          <a href={GEMINI_TERMS_PAGE} target="_blank" rel="noopener noreferrer">Read the terms</a>
        </p>
        <p>Your key stays on this device.</p>
      </div>
      <div className="cs-quickstart-actions">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!key.trim() || busy} onClick={() => void check()}>
          {busy ? 'Checking…' : 'Check my key and start'}
        </button>
        <button type="button" className="cs-btn" onClick={onSkip}>Skip for now</button>
      </div>
    </section>
  );
}
