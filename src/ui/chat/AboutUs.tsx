import { useEffect, useState } from 'react';
import { loadCompanion, saveCompanion } from '../../adapters/companionStore';
import { notesEdited } from '../../adapters/outreach';
import { isRisk } from '../../domain/recall';
import { afterNotesEdit, type Companion } from '../../domain/companion';
import { STYLE_MAX, withCoachNote, withCoachPrivate, withStyle } from '../../domain/personality';
import { useSheetStore } from '../../state/useSheetStore';
import { EditorPopout } from '../components/EditorPopout';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { ModePicker } from './ModePicker';
import { withMode } from '../../domain/modes';
import { useSaveOnClose } from '../useKeptDraft';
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
  useSaveOnClose(() => { if (style !== companion.style) change(style); });
  /** The last thing forgotten, and where it was, until this closes. */
  const [forgot, setForgot] = useState<{ fact: Companion['facts'][number]; at: number } | null>(null);
  return (
    <section aria-label="Settings">
      <h3>How I talk to you</h3>
      <ModePicker now={companion} onPick={(mode) => onChange(withMode(companion, mode))} />
      <label className="cs-quickstart-field">
        Anything else, in your words, one thing on each line
        <GrowingTextarea value={style} maxLength={STYLE_MAX} placeholder="Keep it light. No jokes about work." onChange={(e) => setStyle(e.target.value)} onBlur={() => change(style)} />
      </label>
      <p>You can also just tell me in chat, such as “be Tank”. What you write here beats the choice above.</p>
      <button type="button" className="cs-btn" disabled={!style} onClick={() => change('')}>Reset</button>
      <Earlier title="Earlier versions" versions={companion.styleWas} onUse={change} />
      <h3>What I know about you</h3>
      <CoachingNote companion={companion} onChange={onChange} />
      {companion.facts.length === 0 ? <p>Nothing yet.</p> : <p>When we chat using your Gemini key, what fits the chat goes to Google.</p>}
      {companion.facts.some(isRisk) ? <p>I try to keep allergies and health risks in mind, but I can miss things. Always check food, medicine and anything else that matters yourself. If I say nothing, that doesn’t mean it’s safe.</p> : null}
      {forgot ? (
        <p role="status">Forgotten. <button type="button" className="cs-btn" onClick={() => { onChange({ ...companion, facts: [...companion.facts.slice(0, forgot.at), forgot.fact, ...companion.facts.slice(forgot.at)] }); setForgot(null); }}>Undo</button></p>
      ) : null}
      {companion.facts.map((f) => (
        <div key={f.id} className="cs-sheet-chat-fact">
          <GrowingTextarea value={f.text} aria-label="Something I know" onChange={(e) => onChange({ ...companion, facts: companion.facts.map((x) => (x.id === f.id ? { ...x, text: e.target.value } : x)) })} />
          <small>{new Date(f.at).toLocaleDateString([], { dateStyle: 'medium' })}. You said: “{f.said.length > 160 ? `${f.said.slice(0, 160)}…` : f.said}”</small>
          <button type="button" className="cs-btn" onClick={() => { setForgot({ fact: f, at: companion.facts.indexOf(f) }); onChange({ ...companion, facts: companion.facts.filter((x) => x.id !== f.id) }); }}>Forget</button>
        </div>
      ))}
      <p>If you are struggling, talk to someone you trust or your local emergency number, not me. In the UK and Ireland, Samaritans are free on 116 123, day or night.</p>
      <p>Saved on this device and in your backups, not in Google Drive.</p>
    </section>
  );
}

/** How to coach them: how blunt to be, what angle helps and what has worked. Chat adds to it when they say so. */
function CoachingNote({ companion, onChange }: { companion: Companion; onChange: (next: Companion) => void }) {
  const [text, setText] = useState(companion.coach?.text ?? '');
  const change = (next: string) => {
    const changed = withCoachNote(companion, next, new Date().toISOString());
    setText(changed.coach?.text ?? '');
    if (changed !== companion) onChange(changed);
  };
  useSaveOnClose(() => { if (text !== (companion.coach?.text ?? '')) change(text); });
  const hidden = !!companion.coach?.sensitive;
  return (
    <>
      <label className="cs-quickstart-field">
        How to coach you
        <GrowingTextarea value={text} maxLength={STYLE_MAX} placeholder="How blunt to be, what helps, what has worked" onChange={(e) => setText(e.target.value)} onBlur={() => change(text)} />
      </label>
      <div className="cs-scheduled"><label><input type="checkbox" checked={hidden} onChange={(e) => onChange(withCoachPrivate(withCoachNote(companion, text, new Date().toISOString()), e.target.checked))} />Keep this note private</label></div>
      <p>{hidden ? 'This note stays on this device, so it does not change how I talk.' : 'When we chat using your Gemini key, this note goes to Google. I add to it when you tell me things like “be blunter”.'}</p>
      <Earlier title="Earlier coaching notes" versions={companion.coach?.was} onUse={change} />
    </>
  );
}

function Earlier({ title, versions = [], onUse }: { title: string; versions?: { at: string; style: string }[]; onUse: (style: string) => void }) {
  const [open, setOpen] = useState(false);
  if (!versions.length) return null;
  return (
    <EditorPopout label={title} title={title} open={open} onOpenChange={setOpen}>
      {[...versions].reverse().map((v, i) => (
        <div key={`${v.at}-${i}`} className="cs-sheet-chat-fact">
          <p style={{ whiteSpace: 'pre-line' }}>{v.style}</p>
          <small>Until {new Date(v.at).toLocaleDateString([], { dateStyle: 'medium' })}</small>
          <button type="button" className="cs-btn" onClick={() => { onUse(v.style); setOpen(false); }}>Use this one</button>
        </div>
      ))}
    </EditorPopout>
  );
}
