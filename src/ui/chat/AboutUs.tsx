import { useEffect, useState } from 'react';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { notesEdited } from '../../adapters/outreach';
import { afterNotesEdit, type Companion } from '../../domain/companion';
import { linesOf, pushOf, STYLE_MAX, STYLE_PRESETS, togglePreset, withPush, withStyle, type Push } from '../../domain/personality';
import { useSheetStore } from '../../state/useSheetStore';
import { EditorPopout } from '../components/EditorPopout';
import { GrowingTextarea } from '../components/GrowingTextarea';
import '../welcome/quickstart.css';
import './sheetChat.css';

/** The same notes, opened from Settings: loaded once, saved on every change. */
export function SavedAboutUs() {
  const [companion, setCompanion] = useState<Companion | null>(null);
  const [failed, setFailed] = useState<'open' | 'save' | null>(null);
  useEffect(() => { void loadCompanion().then(setCompanion, () => setFailed('open')); }, []);
  const { sheet } = useSheetStore();
  const keep = (edited: Companion) => {
    const next = companion ? afterNotesEdit(companion, edited, sheet.name) : edited;
    setCompanion(next);
    void saveCompanion(next).then(() => {
      setFailed(null);
      notesEdited(companion ?? edited, next, sheet);
    }, () => setFailed('save'));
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
  const change = (next: string) => {
    const changed = withStyle(companion, next, new Date().toISOString());
    setStyle(changed.style);
    if (changed !== companion) onChange(changed);
  };
  const [showEarlier, setShowEarlier] = useState(false);
  const lines = linesOf(style);
  const push = pushOf({ style });
  const earlier = [...(companion.styleWas ?? [])].reverse();
  return (
    <section aria-label="Settings">
      <label className="cs-quickstart-field">
        In your words, one thing on each line
        <GrowingTextarea value={style} maxLength={STYLE_MAX} placeholder="Plain, friendly and quiet" onChange={(e) => setStyle(e.target.value)} onBlur={() => change(style)} />
      </label>
      <p>You can also just tell me in chat. If two lines clash, I follow the lower one.</p>
      <div className="cs-sheet-chat-options" role="group" aria-label="Quick picks">
        {STYLE_PRESETS.map((p) => (
          <button key={p.label} type="button" className={`cs-btn ${lines.includes(p.style) ? 'cs-btn-gold' : ''}`} aria-pressed={lines.includes(p.style)} onClick={() => change(togglePreset(style, p.style))}>{p.label}</button>
        ))}
        <button type="button" className="cs-btn" disabled={!style} onClick={() => change('')}>Reset</button>
      </div>
      <div className="cs-sheet-chat-options" role="group" aria-label="How firmly I nudge you">
        <p>How firmly I nudge you</p>
        {(['gentle', 'steady', 'firm'] as Push[]).map((p) => (
          <button key={p} type="button" className={`cs-btn ${push === p ? 'cs-btn-gold' : ''}`} aria-pressed={push === p} onClick={() => { if (push !== p) change(withPush(style, p)); }}>{p[0].toUpperCase() + p.slice(1)}</button>
        ))}
      </div>
      {earlier.length ? (
        <EditorPopout label="Earlier versions" title="Earlier versions" open={showEarlier} onOpenChange={setShowEarlier}>
          {earlier.map((v, i) => (
            <div key={`${v.at}-${i}`} className="cs-sheet-chat-fact">
              <p style={{ whiteSpace: 'pre-line' }}>{v.style}</p>
              <small>Until {new Date(v.at).toLocaleDateString([], { dateStyle: 'medium' })}</small>
              <button type="button" className="cs-btn" onClick={() => { change(v.style); setShowEarlier(false); }}>Use this one</button>
            </div>
          ))}
        </EditorPopout>
      ) : null}
      <h3>What I know about you</h3>
      {companion.facts.length === 0 ? <p>Nothing yet.</p> : <p>When we chat using your Gemini key, what fits the chat goes to Google.</p>}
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
