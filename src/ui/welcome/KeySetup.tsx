import { useState } from 'react';
import { checkGeminiKey, GEMINI_KEY_PAGE, GEMINI_TERMS_PAGE } from '../../adapters/gemini';

/** CS-164: connects the player's own Gemini key: a free one first, a paid or shared one beside it. */
export function KeySetup({ onReady, onSkip }: { onReady: (key: string) => Promise<void>; onSkip: () => void }) {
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
      setProblem(err instanceof Error ? err.message : 'That did not work. Try again.');
      setBusy(false);
    }
  };

  return (
    <section className="cs-key-setup" aria-label="Set up chat">
      <p>To talk back, I use Google’s Gemini. It needs a key, which is like a password that lets me ask it things.</p>
      <div className="cs-key-kinds" role="group" aria-label="Which key">
        <button type="button" className={`cs-btn ${kind === 'free' ? 'cs-btn-gold' : ''}`} aria-pressed={kind === 'free'} onClick={() => setKind('free')}>
          Set up a free key
        </button>
        <button type="button" className={`cs-btn ${kind === 'paid' ? 'cs-btn-gold' : ''}`} aria-pressed={kind === 'paid'} onClick={() => setKind('paid')}>
          Use a paid or shared key
        </button>
      </div>
      {kind === 'free' ? (
        <ol>
          <li>
            Open <a href={GEMINI_KEY_PAGE} target="_blank" rel="noopener noreferrer">Google’s key page</a> and sign in with your Google account.
          </li>
          <li>Read Google’s terms if it shows them. Copy the key you see there. If there isn’t one, tap <strong>Create API key</strong> first.</li>
          <li>Come back here and paste it below.</li>
        </ol>
      ) : (
        <>
          <p>
            Paste a key from an account with billing turned on. You can make one on <a href={GEMINI_KEY_PAGE} target="_blank" rel="noopener noreferrer">Google’s key page</a>. Google charges that account for what you use.
          </p>
          <p>
            If the key is someone else’s, they can see how much it is used. I ask Google to keep your chats out of their logs, and I never send anyone else’s sheet or chats.
          </p>
        </>
      )}
      <label className="cs-quickstart-field">
        Paste your key
        <input type="password" value={key} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={(e) => setKey(e.target.value)} />
      </label>
      <div className="cs-key-note">
        <strong>Before you start</strong>
        <p>Your messages, your sheet and my notes about you go to Google each time we talk. Things you marked sensitive are left out.</p>
        <p>
          {kind === 'free'
            ? 'With a free key, Google may use them to improve its products, and people there may read them. In the UK, EEA and Switzerland it says it does not use them that way. Either way, leave out anything you would hate to share.'
            : 'With a paid key, Google says it does not use them to improve its products. It keeps them for a limited time to check for misuse.'}
        </p>
        <p>
          Google’s rules say you must be 18 or over, and that Gemini keys are for professional or business use.
          {kind === 'free' ? ' They also say apps offered to people in the UK, EEA and Switzerland should use a paid key, so a free key may not meet them there.' : ''}{' '}
          <a href={GEMINI_TERMS_PAGE} target="_blank" rel="noopener noreferrer">Read the terms</a>
        </p>
        <p>Your key stays on this device.</p>
      </div>
      {problem ? <p role="alert">{problem}</p> : null}
      <div className="cs-quickstart-actions">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!key.trim() || busy} onClick={() => void check()}>
          {busy ? 'Checking…' : 'Check my key and start'}
        </button>
        <button type="button" className="cs-btn" onClick={onSkip}>Skip for now</button>
      </div>
    </section>
  );
}
