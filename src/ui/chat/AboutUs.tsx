import { useEffect, useState } from 'react';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { STYLE_MAX, STYLE_PRESETS, withStyle, type Companion } from '../../domain/companion';
import { GrowingTextarea } from '../components/GrowingTextarea';
import '../welcome/quickstart.css';
import './sheetChat.css';

/** The same notes, opened from Settings: loaded once, saved on every change. */
export function SavedAboutUs() {
  const [companion, setCompanion] = useState<Companion | null>(null);
  const [failed, setFailed] = useState<'open' | 'save' | null>(null);
  useEffect(() => { void loadCompanion().then(setCompanion, () => setFailed('open')); }, []);
  const keep = (next: Companion) => {
    setCompanion(next);
    void saveCompanion(next).then(() => setFailed(null), () => setFailed('save'));
  };
  return (
    <>
      {companion ? <AboutUs companion={companion} onChange={keep} /> : null}
      {failed === 'open' ? <p role="alert">These notes did not open. They have not changed. Close Settings and try again.</p> : null}
      {failed === 'save' ? <p role="alert">Your last change is not saved. Free up some space on this device, then change it again.</p> : null}
    </>
  );
}

/** What shapes the chat, all of it the player's to read, change and remove. */
export function AboutUs({ companion, onChange }: { companion: Companion; onChange: (next: Companion) => void }) {
  const [style, setStyle] = useState(companion.style);
  return (
    <section aria-label="Settings">
      <label className="cs-quickstart-field">
        In your words
        <GrowingTextarea value={style} maxLength={STYLE_MAX} placeholder="Plain, friendly and quiet" onChange={(e) => setStyle(e.target.value)} onBlur={() => { if (style.trim() !== companion.style) onChange(withStyle(companion, style.trim())); }} />
      </label>
      <div className="cs-sheet-chat-options" role="group" aria-label="Quick picks">
        {STYLE_PRESETS.map((p) => (
          <button key={p.label} type="button" className={`cs-btn ${style === p.style ? 'cs-btn-gold' : ''}`} aria-pressed={style === p.style} onClick={() => { setStyle(p.style); onChange(withStyle(companion, p.style)); }}>{p.label}</button>
        ))}
        <button type="button" className="cs-btn" disabled={!style} onClick={() => { setStyle(''); onChange(withStyle(companion, '')); }}>Reset</button>
      </div>
      <h3>What I know about you</h3>
      {companion.facts.length === 0 ? <p>Nothing yet.</p> : <p>What fits the chat is sent to Google with each message.</p>}
      {companion.facts.map((f) => (
        <div key={f.id} className="cs-sheet-chat-fact">
          <GrowingTextarea value={f.text} aria-label="Something I know" onChange={(e) => onChange({ ...companion, facts: companion.facts.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)) })} />
          <small>{new Date(f.at).toLocaleDateString([], { dateStyle: 'medium' })}. You said: “{f.said.length > 160 ? `${f.said.slice(0, 160)}…` : f.said}”</small>
          <button type="button" className="cs-btn" onClick={() => onChange({ ...companion, facts: companion.facts.filter((x) => x.id !== f.id) })}>Forget</button>
        </div>
      ))}
      <p>If you are struggling, talk to someone you trust or your local emergency number, not me. In the UK and Ireland, Samaritans are free on 116 123, day or night.</p>
      <p>Saved on this device and in your backups, not in Google Drive.</p>
    </section>
  );
}
