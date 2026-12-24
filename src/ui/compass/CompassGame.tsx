import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { describeSheetOperation, type AISettings } from '../../adapters/ai';
import { loadChat } from '../../adapters/chatLog';
import { loadCompanion } from '../../adapters/companionStore';
import { loadCompass, saveCompass } from '../../adapters/compassStore';
import { writeQuestions } from '../../adapters/compassWriter';
import { GeminiError } from '../../adapters/gemini';
import { IndexedDbStorageAdapter } from '../../adapters/storage';
import { isHardDay } from '../../domain/backupReminder';
import { offerLines, onlyAdds, takesAway } from '../../domain/chatChanges';
import { comesFirst, timeToStop } from '../../domain/emergency';
import { calmNames, changesFor, COMPASS_MODES, fill, NEW_MEMORY, nextRound, usable, type Choice, type CompassMemory, type CompassMode, type Question, type Step } from '../../domain/compass';
import { MODE_LOOKS } from '../../domain/compassModes';
import { builtIn } from '../../domain/compassQuestions';
import { unasked, wantsWriting } from '../../domain/compassWriting';
import type { SheetOperation, SheetV2 } from '../../domain/types';
import { MEASURE_META } from '../../domain/types';
import { PAINTED_ART } from '../../assets/artManifest';
import { useSheetStore } from '../../state/useSheetStore';
import { ChatHelp } from '../chat/ChatHelp';
import { useEscapeClose } from '../components/useEscapeClose';
import { doneHaptic, tapHaptic } from '../mobile/haptics';
import { choiceArt, picturesFor } from './answerArt';
import './compass.css';

const pictureOf = (m: CompassMode) => PAINTED_ART[MODE_LOOKS[m].picture];
const coloursOf = (m: CompassMode) => { const { glow, deep, edge } = MODE_LOOKS[m].colours; return { '--glow': glow, '--deep': deep, '--edge': edge } as CSSProperties; };

const DAY_MS = 86_400_000;
const BUSY = 'Writing some about you…';
const NOT_NOW = 'I could not write yours just now. These are good ones too.';

/** What they said lately in Chat counts too, so a hard day there is a hard day here. */
async function heavyInChat(): Promise<boolean> {
  const { chatId } = await loadCompanion();
  const chat = chatId ? await loadChat(chatId) : undefined;
  return !!chat?.messages.filter((m) => m.from === 'me' && Date.now() - Date.parse(m.at) < DAY_MS).slice(-6).some((m) => timeToStop(m.text));
}

interface Picked {
  label: string;
  say?: string;
  ops: SheetOperation[];
  /** Typed rather than tapped, so it can be put right. */
  words?: string;
}

export function CompassGame({ onClose, onOpenChat }: { onClose: () => void; onOpenChat: (text?: string) => void }) {
  const { sheet, todayIso, applyOperations, undo } = useSheetStore();
  useEscapeClose(true, onClose);
  const [memory, setMemory] = useState<CompassMemory>(NEW_MEMORY);
  const memoryRef = useRef(memory);
  const [ready, setReady] = useState(false);
  const [heavy, setHeavy] = useState(false);
  const [key, setKey] = useState('');
  const [writing, setWriting] = useState('');
  const [mode, setMode] = useState<CompassMode | null>(null);
  const [round, setRound] = useState<Question[]>([]);
  const [at, setAt] = useState(0);
  const [added, setAdded] = useState<{ lines: string[]; sheet: SheetV2 }[]>([]);
  const hardDay = heavy || isHardDay(sheet, new Date());

  const remember = (next: CompassMemory) => {
    memoryRef.current = next;
    setMemory(next);
    // Forgetting what was asked only means it may be asked again, so a full device is not worth an alarm here.
    void saveCompass(next).catch(() => undefined);
  };

  const here = useRef(true);
  const write = async (withKey: string) => {
    if (!withKey || !wantsWriting(memoryRef.current, Date.now())) return;
    setWriting(BUSY);
    try {
      const next = await writeQuestions(withKey, sheet, todayIso);
      if (!here.current) return;
      // Whatever they answered or switched meanwhile still stands.
      const now = memoryRef.current;
      remember({ ...next, forMe: now.forMe, seen: { ...next.seen, ...now.seen } });
      setWriting(unasked(next).length ? '' : NOT_NOW);
    } catch (err) {
      // Only what they can wait for or fix is worth Google's reason. The rest is not about anything they did.
      if (here.current) setWriting(err instanceof GeminiError && !['blocked', 'garbled', 'other'].includes(err.problem) ? err.message : NOT_NOW);
    }
  };
  const setForMe = (forMe: boolean) => {
    remember({ ...memoryRef.current, forMe });
    if (forMe) void write(key);
    else setWriting('');
  };

  useEffect(() => {
    let live = true;
    here.current = true;
    const settings = new IndexedDbStorageAdapter().loadSettings<AISettings>().catch(() => null);
    void Promise.all([loadCompass().catch(() => NEW_MEMORY), heavyInChat().catch(() => false), settings]).then(([saved, low, ai]) => {
      if (!live) return;
      setKey(ai?.geminiKey ?? '');
      memoryRef.current = saved;
      setMemory(saved);
      setHeavy(low);
      setReady(true);
      void write(ai?.geminiKey ?? '');
    });
    return () => { live = false; here.current = false; };
    // Once per opening.
  }, []);

  const start = (next: CompassMode) => {
    tapHaptic();
    setMode(next);
    setAdded([]);
    setAt(0);
    setRound(nextRound(builtIn(next, sheet, todayIso), { sheet, memory: memoryRef.current, mode: next, hardDay, todayIso, nowMs: Date.now() }));
  };

  /** On to the next one that still makes sense, since an answer may have settled a later question. */
  const advance = (now: SheetV2) => {
    const seen = { ...memoryRef.current.seen, [round[at].id]: new Date().toISOString() };
    remember({ ...memoryRef.current, seen });
    let next = at + 1;
    while (next < round.length && !usable(round[next], now, todayIso)) next += 1;
    setAt(next);
  };

  const add = (picked: Picked) => {
    if (!picked.ops.length) return advance(sheet);
    const lines = linesFor(picked.ops, sheet);
    const result = applyOperations(picked.ops, todayIso);
    setAdded((prev) => [...prev, { lines, sheet: result.sheet }]);
    doneHaptic();
    advance(result.sheet);
  };
  const last = added.at(-1);
  // Undo takes back the newest change, so it is only offered while that change is the newest.
  const takeBack = last && last.sheet === sheet ? () => { undo(); setAdded((prev) => prev.slice(0, -1)); } : undefined;

  const question = mode ? round[at] : undefined;
  return (
    <div className="cs-compass" style={mode ? coloursOf(mode) : undefined} role="dialog" aria-modal="true" aria-label="Compass">
      <header className="cs-compass-top">
        <button type="button" className="cs-compass-x" aria-label="Close Compass" onClick={onClose}>✕</button>
        {mode ? (
          <div className="cs-compass-bar" role="progressbar" aria-label="Questions answered" aria-valuemin={0} aria-valuemax={round.length} aria-valuenow={Math.min(at, round.length)}>
            {round.map((q, i) => <span key={q.id} className={i < at ? 'is-done' : ''} />)}
          </div>
        ) : <h1>Compass</h1>}
        {question ? <button type="button" className="cs-compass-skip" onClick={() => advance(sheet)}>Skip</button> : <span className="cs-compass-gap" />}
      </header>

      {!mode ? (
        <main className="cs-compass-home">
          <p className="cs-compass-lead">{hardDay ? 'Sounds like a hard day. Nothing here needs doing.' : 'What are you in the mood for?'}</p>
          <div className="cs-compass-moods">
            {COMPASS_MODES.map((m) => (
              <button key={m} type="button" className="cs-compass-mood" style={coloursOf(m)} disabled={!ready} onClick={() => start(m)}>
                <img src={pictureOf(m)} alt="" />
                <strong>{MODE_LOOKS[m].name}</strong>
                <span>{(hardDay && MODE_LOOKS[m].gentle) || MODE_LOOKS[m].line}</span>
              </button>
            ))}
          </div>
          {!ready ? null : key ? (
            <div className="cs-compass-mine">
              <label><input type="checkbox" checked={!!memory.forMe} onChange={(e) => setForMe(e.target.checked)} />Ask me questions written about me</label>
              <p role="status">{(memory.forMe && writing) || (memory.forMe && unasked(memory).length ? `${unasked(memory).length} written and waiting.` : 'Sends your sheet and Chat’s notes to Google, but nothing marked sensitive.')}</p>
            </div>
          ) : <button type="button" className="cs-compass-quiet" onClick={() => onOpenChat()}>Set up Chat to get questions about you</button>}
        </main>
      ) : question ? (
        <Ask key={question.id} question={question} sheet={sheet} todayIso={todayIso} mode={mode} onAnswer={add} onOpenChat={onOpenChat} onStop={() => setAt(round.length)}
          note={last ? <p className="cs-compass-added" role="status"><span>{last.lines.join(', ')}</span>{takeBack ? <button type="button" onClick={takeBack}>Undo</button> : null}</p> : null} />
      ) : (
        <main className="cs-compass-end">
          <img src={pictureOf(mode)} alt="" />
          <h2>{added.length ? MODE_LOOKS[mode].done : 'Nothing changed, and that’s fine.'}</h2>
          {added.length ? (
            <>
              <p>On your sheet now</p>
              <ul>{added.flatMap((a) => a.lines).map((line, i) => <li key={i}>{line}</li>)}</ul>
              {takeBack ? <button type="button" className="cs-compass-quiet" onClick={takeBack}>Undo the last one</button> : null}
            </>
          ) : null}
          <footer>
            {hardDay ? null : <button type="button" className="cs-compass-go" onClick={() => start(mode)}>Go again</button>}
            <button type="button" className="cs-compass-quiet" onClick={() => setMode(null)}>Change mood</button>
            <button type="button" className={hardDay ? 'cs-compass-go' : 'cs-compass-quiet'} onClick={onClose}>Done</button>
          </footer>
        </main>
      )}
    </div>
  );
}

const linesFor = (ops: SheetOperation[], sheet: SheetV2) => offerLines(ops, sheet, (op) => (op.type === 'checkIn' ? `Check-in: ${Object.entries(op.patch).map(([k, v]) => `${MEASURE_META.find((m) => m.id === k)?.label ?? k} ${v}`).join(', ')}` : describeSheetOperation(op, sheet))).map((l) => calmNames([l.text, ...l.minions].join(': '), sheet));

/** One question, and whatever it leads to, up to the moment something is added. */
function Ask({ question, sheet, todayIso, mode, note, onAnswer, onOpenChat, onStop }: {
  question: Question; sheet: SheetV2; todayIso: string; mode: CompassMode; note: ReactNode;
  onAnswer: (picked: Picked) => void; onOpenChat: (text?: string) => void; onStop: () => void;
}) {
  const [steps, setSteps] = useState<{ step: Step; art?: string }[]>([{ step: question }]);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [typing, setTyping] = useState(false);
  const [words, setWords] = useState('');
  const [help, setHelp] = useState('');
  const [hard, setHard] = useState('');
  const [chosen, setChosen] = useState<Choice | null>(null);
  const go = useRef<HTMLButtonElement>(null);
  const { step, art } = steps[steps.length - 1];
  const choices = step.choices ?? [];
  const pictures = useMemo(() => picturesFor(choices), [choices]);
  const own = step.inline ? (chosen ?? choices[0])?.then?.own : step.own;
  const open = !!step.own && (typing || !choices.length);
  // Only while the general name is still free, so tapping it always does something.
  const plain = step.own?.plain && changesFor(fill(step.own.add ?? [], step.own.slot, step.own.plain), sheet, todayIso).length ? step.own.plain : '';
  useEffect(() => { if (picked) go.current?.focus({ preventScroll: true }); }, [picked]);

  const on = (next: Step, picture?: string) => {
    const ok = usable(next, sheet, todayIso);
    if (!ok) return false;
    setSteps([...steps, { step: ok, art: picture ?? art }]);
    setTyping(false);
    setWords('');
    setHelp('');
    return true;
  };
  const back = () => {
    setSteps(steps.slice(0, -1));
    setTyping(false);
    setWords('');
    setHelp('');
  };
  const pick = (c: Choice) => {
    tapHaptic();
    if (step.inline) {
      // A name they typed stays when they change their mind about who it is for.
      if (!words.trim() || words === chosen?.then?.own?.plain) setWords(c.then?.own?.plain ?? '');
      setChosen(c);
      setHelp('');
      return;
    }
    if (c.then) on(c.then, choiceArt(c));
    else setPicked({ label: c.label, say: c.say, ops: changesFor(c.add, sheet, todayIso) });
  };
  const say = (e: FormEvent) => {
    e.preventDefault();
    const text = words.trim();
    if (!text || !own) return;
    if (!hard && timeToStop(text)) {
      setHard(text);
      return;
    }
    use(text);
  };
  const use = (text: string) => {
    const mine = own!;
    setHard('');
    if (mine.then) {
      on(fill(mine.then, mine.slot, text));
      return;
    }
    const ops = changesFor(fill(mine.add ?? [], mine.slot, text), sheet, todayIso);
    if (!ops.length) setHelp(mine.help ?? 'That is on your sheet already.');
    else if (step.inline) onAnswer({ label: text, ops });
    else setPicked({ label: text, words: text, say: mine.say, ops });
  };

  if (hard) {
    const danger = comesFirst(hard);
    return (
      <main className="cs-compass-end">
        <h2>{danger ? 'Let’s stop the questions.' : 'That sounds like a lot.'}</h2>
        <ChatHelp said={[hard]} />
        {danger ? null : <p>We can leave the questions there. What you wrote is still here.</p>}
        <footer>
          <button type="button" className="cs-compass-go" onClick={() => onOpenChat(hard)}>Talk about it in Chat</button>
          {danger ? null : <button type="button" className="cs-compass-quiet" onClick={() => use(hard)}>Carry on with my answer</button>}
          <button type="button" className="cs-compass-quiet" onClick={onStop}>Stop here</button>
        </footer>
      </main>
    );
  }

  const lines = picked ? linesFor(picked.ops, sheet) : [];
  const verb = !picked?.ops.length ? 'Next' : picked.ops.every(takesAway) ? 'Take it off' : onlyAdds(picked.ops, sheet) ? 'Add it' : 'Change it';
  return (
    <>
      <main className="cs-compass-ask" key={steps.length} inert={!!picked}>
        {note && steps.length === 1 ? note : null}
        <div className="cs-compass-q">
          <img className={art ? 'is-answer' : ''} src={art ?? pictureOf(mode)} alt="" />
          <h2>{step.ask}</h2>
        </div>
        {choices.length ? (
          <div className={`cs-compass-choices ${pictures ? 'has-art' : ''} ${step.inline ? 'is-inline' : ''}`} role="group" aria-label="Answers">
            {choices.map((c, i) => (
              <button key={c.label} type="button" style={{ '--i': i } as CSSProperties} className={(chosen ?? picked)?.label === c.label ? 'is-picked' : ''} aria-pressed={step.inline ? chosen === c : undefined} onClick={() => pick(c)}>
                {pictures ? <img src={pictures[i]} alt="" /> : null}
                <span>{c.label}</span>
              </button>
            ))}
          </div>
        ) : null}
        {step.inline ? (
          // Its room is kept before anything is picked, so the pictures stay put under their finger.
          <form className={`cs-compass-name ${chosen ? '' : 'is-waiting'}`} onSubmit={say}>
            <label htmlFor="cs-compass-name">{chosen?.then?.ask ?? choices[0]?.then?.ask}</label>
            <input id="cs-compass-name" className="cs-input" value={words} placeholder={own?.hint} maxLength={60} autoComplete="off" enterKeyHint="done"
              // The first tap picks up the general name whole, so typing replaces it.
              onFocus={(e) => { if (words === own?.plain) e.target.select(); }}
              onChange={(e) => { setWords(e.target.value); setHelp(''); }} />
            <p role={help ? 'alert' : undefined}>{help || `Keep ${own?.plain} or pick a name. You’ll find your new companion in Allies.`}</p>
            <button type="submit" className="cs-compass-go" disabled={!words.trim()}>Add to Allies</button>
          </form>
        ) : null}
        {open ? (
          <form className="cs-compass-own" onSubmit={say}>
            <input className="cs-input" aria-label={step.ask} placeholder={step.own!.hint} value={words} maxLength={160} autoComplete="off" enterKeyHint="done"
              autoFocus={typing} onChange={(e) => { setWords(e.target.value); setHelp(''); }} />
            <button type="submit" className="cs-compass-go" disabled={!words.trim()}>OK</button>
            {help ? <p role="alert">{help}</p> : null}
          </form>
        ) : null}
        <div className="cs-compass-more">
          {open && plain ? <button type="button" className="cs-compass-quiet" onClick={() => use(plain)}>Keep “{plain}”</button> : null}
          {steps.length > 1 ? <button type="button" className="cs-compass-quiet" onClick={back}>Back</button> : null}
          {step.own && !open ? <button type="button" className="cs-compass-quiet" onClick={() => setTyping(true)}>In my own words</button> : null}
        </div>
      </main>
      {picked ? (
        <section className="cs-compass-result" aria-label="Your answer" aria-live="polite">
          {picked.say ? <p className="cs-compass-say">{picked.say}</p> : null}
          {lines.length ? <><small>{verb === 'Add it' ? 'Goes on your sheet' : 'Changes your sheet'}</small><ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul></> : null}
          <button ref={go} type="button" className="cs-compass-go" onClick={() => onAnswer(picked)}>{verb}</button>
          <button type="button" className="cs-compass-quiet" onClick={() => setPicked(null)}>{picked.words ? 'Change the words' : 'Not that one'}</button>
        </section>
      ) : null}
    </>
  );
}
