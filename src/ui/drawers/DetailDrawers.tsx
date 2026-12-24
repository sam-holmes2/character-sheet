import { useCatalogueView } from '../../state/useCatalogueView';
import { textSize } from '../textSize';
import { coreClassFor } from '../../domain/catalogueView';
import { coreEnemyFor } from '../../domain/bestiary';
import { DragRange, TierPicker } from './TierPicker';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  addDaysIso,
  getBeltProgress,
} from '../../domain/belts';
import { dayName, makeId } from '../../domain/actions';
import { sanitizeQuestLinks, type Enemy, type EnemyRank, type PlayerText, type Quest, type QuestKind, type QuestLink, type QuestStep, type SheetOperation } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { completionDate, remindsFor } from '../../domain/questSchedule';
import { questDueField } from '../../domain/questDue';
import {
  enemyArtKey,
  ELEMENT_ART,
  ELEMENT_COLORS,
  QUEST_KIND_META,
  WEEKDAY_SHORT,
  enemyLabel,
  resolveEnemyArt,
  resolveSkillArt,
} from '../format';
import { useEscapeClose } from '../components/useEscapeClose';
import { useOneAtATime } from '../components/useOneAtATime';
import { isNativeApp } from '../../platform';
import { useCapabilities } from '../capabilities';
import { QuestInsightsPanel } from './QuestInsightsPanel';
import { QuestDueInput } from '../components/QuestDueInput';
import { QuestLinks } from '../components/QuestLinks';
import { questArtwork } from '../questArtwork';
import { GrowingTextarea } from '../components/GrowingTextarea';
import { ItemHead, ItemWords } from '../components/ItemPage';
import { minionOps, Minions, NO_MINION_DRAFT } from './Minions';
import { SensitiveToggle } from './SensitiveToggle';
import './detailPopouts.css';

export type DetailSelection =
  | { kind: 'skill'; id: string }
  | { kind: 'enemy'; id: string }
  | { kind: 'quest'; id: string }
  | { kind: 'main' }
  | null;

interface DetailDrawerProps {
  selection: DetailSelection;
  onClose: () => void;
  /** Opens another item's page in place of this one. */
  onOpen: (selection: DetailSelection) => void;
}

type FlushRef = MutableRefObject<(() => void) | null>;

/** CS-5: only the fields the form changed, so closing without edits writes nothing. */
function changedOnly<T extends Record<string, unknown>>(next: T, before: T): Partial<T> {
  const out: Partial<T> = {};
  for (const key of Object.keys(next) as (keyof T)[]) {
    if (JSON.stringify(next[key]) !== JSON.stringify(before[key])) out[key] = next[key];
  }
  return out;
}

function PinButton({ on, kind, id }: { on: boolean; kind: 'skill' | 'enemy' | 'quest'; id: string }) {
  const { applyOperations } = useSheetStore();
  return (
    <button type="button" className={`cs-btn ${on ? 'cs-btn-active' : ''}`} aria-pressed={on} onClick={() => applyOperations([{ type: 'togglePin', targetKind: kind, id }])}>
      {on ? 'Pinned' : 'Pin to sheet'}
    </button>
  );
}

/** Shared enemy names are kept in capitals; in a list they read as words. The player's own name stays as typed. */
function enemyName(enemy: Enemy): string {
  const { name } = enemy;
  return enemy.creatureKey && !enemy.playerText?.name && name === name.toUpperCase() ? name.charAt(0) + name.slice(1).toLowerCase() : name;
}

/** The skills or enemies on the other side of this one, each opening its own page. */
function CounterList({ items, onOpen }: {
  items: { target: NonNullable<DetailSelection>; id: string; name: string; kind?: string; art: string; sensitive?: boolean }[];
  onOpen: (selection: DetailSelection) => void;
}) {
  if (!items.length) return null;
  return (
    <div className="cs-counter-list">
      {items.map(({ target, id, name, kind, art, sensitive }) => (
        <button key={id} type="button" data-sensitive={sensitive ? '' : undefined} onClick={() => onOpen(target)}>
          <img src={art} alt="" />
          <span><b>{name}</b>{kind ? <small>{kind}</small> : null}</span>
        </button>
      ))}
    </div>
  );
}

/** Takes a skill or enemy off the sheet. The message that follows names it and offers Undo. */
function RemoveRow({ kind, id, flushRef, onClose }: { kind: 'skill' | 'enemy'; id: string; flushRef: FlushRef; onClose: () => void }) {
  const { applyOperations } = useSheetStore();
  return (
    <button type="button" className="cs-btn cs-btn-danger" onClick={() => {
      // Half-typed words are saved first, so Undo brings the row back with them.
      flushRef.current?.();
      flushRef.current = null;
      applyOperations([{ type: 'removeRow', targetKind: kind, id }]);
      onClose();
    }}>
      Remove {kind}
    </button>
  );
}

/**
 * CS-234: a drawer section opens as a pop-out, not a native details (the CS-233 mastery pattern).
 * The drawer owns its fields, so closing keeps typed text; Escape, Close or an outside click closes
 * only the pop-out and returns focus to its button. Portalled so a blurred sensitive drawer cannot
 * trap the fixed backdrop or let Enter submit the drawer; `sensitive` carries the drawer's mark over.
 */
function DetailPopout({ label, title, sensitive, children }: { label: string; title: string; sensitive?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const close = () => setOpen(false);
  useEscapeClose(open, close);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    panelRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  return (
    <>
      <button type="button" className="cs-btn cs-detail-popout-open" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => setOpen(true)}>
        {label}
      </button>
      {open && createPortal(
        <div
          className="cs-backdrop is-center cs-detail-popout"
          role="dialog"
          aria-modal="true"
          aria-label={title}
          onClick={(e) => {
            // React events bubble through the portal, so stop here to keep the drawer open.
            e.stopPropagation();
            close();
          }}
        >
          <div className="cs-modal cs-detail-popout-panel" ref={panelRef} tabIndex={-1}
            data-sensitive={sensitive ? '' : undefined} onClick={(e) => e.stopPropagation()}>
            <div className="cs-tier-header">
              <strong>{title}</strong>
              <button type="button" className="cs-btn" onClick={close}>
                Close
              </button>
            </div>
            {children}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}

/**
 * CS-48: "Something is wrong" sends the player's note on a Skill, Quest or Enemy to Compass. Only the private
 * card bridge (CS-227) accepts it, so the public build never shows it.
 */
function ThisIsOff({ item, id, name }: { item: 'skill' | 'quest' | 'enemy'; id: string; name: string }) {
  const caps = useCapabilities();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');
  const once = useOneAtATime();
  if (!import.meta.env.DEV || !caps.cards) return null;
  const send = async () => {
    setState('sending');
    try {
      const r = await fetch('/__cards', {
        signal: AbortSignal.timeout(30_000),
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'flag', item, ref: id, name, note: note.trim() }),
      });
      const ok = r.ok && ((await r.json()) as { ok?: boolean }).ok === true;
      setState(ok ? 'sent' : 'failed');
      if (ok) {
        setNote('');
        setOpen(false);
      }
    } catch {
      setState('failed');
    }
  };
  if (!open) {
    return (
      <div className="cs-item-flag">
        <button type="button" className="cs-btn" onClick={() => { setOpen(true); setState('idle'); }}>Something is wrong</button>
        {state === 'sent' && <span className="cs-muted" role="status">Sent to Compass</span>}
      </div>
    );
  }
  return (
    <div className="cs-item-flag is-open">
      <textarea className="cs-textarea" rows={2} value={note} aria-label="What is wrong" placeholder="What is wrong, in your words"
        onChange={(e) => setNote(e.target.value)} />
      <div className="cs-tier-actions">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!note.trim() || state === 'sending'} onClick={() => void once(send)}>Send to Compass</button>
        <button type="button" className="cs-btn" onClick={() => setOpen(false)}>Cancel</button>
      </div>
      {state === 'failed' && <p className="cs-card-error" role="alert">That did not save. Try again.</p>}
    </div>
  );
}

/**
 * CS-244: the name and description of a Skill or Enemy, first on its page and edited in place, without AI.
 * Only fields typed here are sent (other devices' edits to the rest survive), as one Undo step,
 * on Save or when Escape, X, Close or an outside click closes the pop-out (CS-5).
 */
function RosterText({ targetKind, id, name, description, own, custom, sensitive, flushRef, more, children }: {
  targetKind: 'skill' | 'enemy';
  /** A custom row has no shared name to fall back to, so a blank name is not a save. */
  custom: boolean;
  id: string;
  name: string;
  description: string;
  /** The words this person put over the shared ones, if any. */
  own?: PlayerText;
  sensitive?: boolean;
  flushRef: FlushRef;
  /** Other unsaved changes on the page, saved in the same Undo step. */
  more?: () => SheetOperation[];
  children?: ReactNode;
}) {
  const { applyOperations } = useSheetStore();
  const [draft, setDraft] = useState<PlayerText>({});
  const typed = (field: keyof PlayerText, shown: string): PlayerText => {
    const value = draft[field];
    if (value === undefined || value.trim() === shown.trim() || (field === 'name' && custom && !value.trim())) return {};
    return { [field]: value };
  };
  const text: PlayerText = { ...typed('name', name), ...typed('description', description) };
  const dirty = Object.keys(text).length > 0;
  const words: SheetOperation[] = dirty ? [{ type: 'editRosterText', targetKind, id, text }] : [];
  flushRef.current = () => {
    const ops = [...words, ...(more?.() ?? [])];
    if (ops.length) applyOperations(ops);
  };
  const type = (field: keyof PlayerText) => (value: string) => setDraft((d) => ({ ...d, [field]: value }));

  return (
    <ItemWords name={draft.name ?? name} onName={type('name')} description={draft.description ?? description} onDescription={type('description')}
      placeholder="Say what this means to you" sensitive={sensitive}>
      {children}
      {dirty || (own && !custom) ? (
        <div className="cs-item-more">
          {dirty ? <button type="button" className="cs-btn cs-btn-gold" onClick={() => { applyOperations(words); setDraft({}); }}>Save {targetKind} text</button> : null}
          {own && !custom ? (
            <button type="button" className="cs-btn" onClick={() => {
              applyOperations([{ type: 'editRosterText', targetKind, id, text: { name: '', description: '' } }]);
              setDraft({});
            }}>
              Put the original words back
            </button>
          ) : null}
        </div>
      ) : null}
    </ItemWords>
  );
}

export function DetailDrawer({ selection, onClose, onOpen }: DetailDrawerProps) {
  const flushRef: FlushRef = useRef(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // CS-5: Escape, X and outside-click save typed edits (one Undo step) before closing.
  const flushEdits = () => {
    const flush = flushRef.current;
    flushRef.current = null;
    flush?.();
  };
  const close = () => {
    flushEdits();
    onClose();
  };
  const open = (next: DetailSelection) => {
    flushEdits();
    moved.current = true;
    onOpen(next);
  };
  useEscapeClose(Boolean(selection), close);
  // The button that opened the next page went with the last one, so the keyboard starts at the new page.
  useEffect(() => {
    if (moved.current) {
      // Its title, so a screen reader says which page this is.
      const title = panelRef.current?.querySelector<HTMLElement>('.cs-item-head > strong');
      if (title) title.tabIndex = -1;
      (title ?? panelRef.current)?.focus();
    }
    moved.current = false;
  }, [selection]);

  if (!selection) return null;

  return (
    <div
      className="cs-backdrop is-center"
      role="dialog"
      aria-modal="true"
      aria-label={`${selection.kind} details`}
      onClick={close}
    >
      <div className="cs-modal cs-modal-wide" key={`${selection.kind}-${'id' in selection ? selection.id : ''}`} ref={panelRef} tabIndex={-1}
        onClick={(e) => e.stopPropagation()}>
        {selection.kind === 'skill' && <SkillDetail skillId={selection.id} onClose={close} onOpen={open} flushRef={flushRef} />}
        {selection.kind === 'enemy' && <EnemyDetail enemyId={selection.id} onClose={close} onOpen={open} flushRef={flushRef} />}
        {selection.kind === 'quest' && <QuestDetail questId={selection.id} onClose={close} flushRef={flushRef} />}
        {selection.kind === 'main' && <MainQuestDetail onClose={close} flushRef={flushRef} />}
      </div>
    </div>
  );
}

function SkillDetail({ skillId, onClose, onOpen, flushRef }: { skillId: string; onClose: () => void; onOpen: (selection: DetailSelection) => void; flushRef: FlushRef }) {
  const { sheet, original, adjustSkillMastery, applyOperations } = useCatalogueView();
  const [importance, previewImportance] = useState<number | null>(null);
  const [lists, setLists] = useState<{ motto?: string; benefits?: string; dangers?: string }>({});
  const skill = sheet.skills.find((s) => s.id === skillId);
  if (!skill) return null;

  /** One line each, saved with the name and description. */
  const extraOps = (): SheetOperation[] => {
    const motto = lists.motto?.trim();
    const patch = Object.fromEntries((['benefits', 'dangers'] as const).flatMap((key) => {
      const lines = lists[key]?.split('\n').map((l) => l.trim()).filter(Boolean);
      return lines && JSON.stringify(lines) !== JSON.stringify(skill[key]) ? [[key, lines as string[] | string]] : [];
    }));
    if (motto !== undefined && motto !== skill.motto) patch.motto = motto;
    return Object.keys(patch).length ? [{ type: 'updateSkillInfo', skillId: skill.id, patch }] : [];
  };

  const saved = original.skills.find(s => s.id === skillId);
  const trait = coreClassFor(skill.classArtKey)?.trait;
  const prog = getBeltProgress(skill.mastery);
  const { belt } = prog;
  const counteredEnemies = skill.counterEnemyIds
    .map((id) => sheet.enemies.find((e) => e.id === id))
    .filter((e) => e !== undefined);

  return (
    <>
      <ItemHead onClose={onClose} actions={<PinButton on={!!skill.pinned} kind="skill" id={skill.id} />}>
        {skill.classArtKey ? `${skill.className} · ${skill.role}` : 'Your own skill'}
      </ItemHead>
      <TierPicker key={skill.id} name={skill.classArtKey ? skill.className : skill.name} mastery={skill.mastery} rank={belt.index + 1}
        art={rank => resolveSkillArt(skill.classArtKey, rank - 1)}
        save={value => adjustSkillMastery(skill.id, value)}
        words={
          <RosterText key={`text-${skill.id}`} targetKind="skill" id={skill.id} name={skill.name} own={skill.playerText}
            description={skill.description} custom={!skill.classArtKey} sensitive={skill.sensitive} flushRef={flushRef} more={extraOps}>
            {skill.motto && skill.motto.toLowerCase() !== skill.name.toLowerCase() && <em className="cs-item-motto">“{skill.motto}”</em>}
            {trait && <strong>{trait}</strong>}
          </RosterText>
        }
        after={
          <>
            {saved?.description && saved.description !== skill.description && !skill.id.startsWith('steve-skill-') && (
              <DetailPopout label="Sheet notes" title={`${skill.name} sheet notes`} sensitive={skill.sensitive}>
                <p className="cs-detail-popout-notes">{saved.description}</p>
              </DetailPopout>
            )}
            {skill.benefits.length > 0 && (
              <div style={{ fontSize: textSize('1.125rem'), color: '#9ee2b5' }}>
                <strong>Benefits:</strong> {skill.benefits.join(' · ')}
              </div>
            )}
            {skill.dangers.length > 0 && (
              <div style={{ fontSize: textSize('1.125rem'), color: '#e6a08d' }}>
                <strong>Dangers:</strong> {skill.dangers.join(' · ')}
              </div>
            )}
            <div className="cs-item-more">
              <DetailPopout label={`Importance · ${skill.importance}%`} title="How much it matters to you" sensitive={skill.sensitive}>
                <strong>{importance ?? skill.importance}%</strong>
                <DragRange label="Importance" min={0} max={100} value={importance ?? skill.importance} text={`${importance ?? skill.importance}%`}
                  preview={previewImportance}
                  save={(value) => { if (value !== skill.importance) applyOperations([{ type: 'setScores', skills: [{ skillId: skill.id, importance: value }], enemies: [] }]); }} />
                <p className="cs-muted" style={{ margin: 0 }}>Important skills you have not mastered yet come first in your list.</p>
              </DetailPopout>
              <DetailPopout label="Motto, benefits and dangers" title="Motto, benefits and dangers" sensitive={skill.sensitive}>
                <label style={{ display: 'grid', gap: '0.25rem' }}>
                  <span>Motto</span>
                  <input className="cs-input" type="text" value={lists.motto ?? skill.motto} onChange={(e) => setLists((l) => ({ ...l, motto: e.target.value }))} />
                </label>
                {(['benefits', 'dangers'] as const).map((key) => (
                  <label key={key} style={{ display: 'grid', gap: '0.25rem' }}>
                    <span>{key === 'benefits' ? 'What it gives you, one on each line' : 'What to watch for, one on each line'}</span>
                    <GrowingTextarea className="cs-textarea" value={lists[key] ?? skill[key].join('\n')} onChange={(e) => setLists((l) => ({ ...l, [key]: e.target.value }))} />
                  </label>
                ))}
              </DetailPopout>
            </div>
            <ThisIsOff item="skill" id={skill.id} name={skill.name} />
            {counteredEnemies.length > 0 && (
              <section className="cs-item-counters">
                <h3>Counters</h3>
                <CounterList onOpen={onOpen} items={counteredEnemies.map((e) => (
                  { target: { kind: 'enemy', id: e.id }, id: e.id, name: enemyName(e), art: resolveEnemyArt(enemyArtKey(e), e.rank), sensitive: e.sensitive }
                ))} />
              </section>
            )}
            <div className="cs-tier-actions">
              <SensitiveToggle on={!!skill.sensitive} about={skill.playerText?.name ?? skill.name} onToggle={() => applyOperations([{ type: 'toggleSensitive', targetKind: 'skill', id: skill.id }])} />
              <RemoveRow kind="skill" id={skill.id} flushRef={flushRef} onClose={onClose} />
            </div>
          </>
        } />
    </>
  );
}

function EnemyDetail({ enemyId, onClose, onOpen, flushRef }: { enemyId: string; onClose: () => void; onOpen: (selection: DetailSelection) => void; flushRef: FlushRef }) {
  const { sheet, original, hitEnemy, applyOperations } = useCatalogueView();
  const [minionDraft, setMinionDraft] = useState(NO_MINION_DRAFT);
  const enemy = sheet.enemies.find((e) => e.id === enemyId);
  if (!enemy) return null;

  const saved = original.enemies.find(e => e.id === enemyId);
  const core = coreEnemyFor(enemy.creatureKey);
  const support = core?.counterPriority === 'supporting';
  const counterClass = core && coreClassFor(core.counterClass)?.className;
  const counterSkills = enemy.counterSkillIds
    .map((id) => sheet.skills.find((s) => s.id === id))
    .filter((s) => s !== undefined);

  return (
    <>
      <ItemHead onClose={onClose} actions={<PinButton on={!!enemy.pinned} kind="enemy" id={enemy.id} />}>
        {enemy.creatureKey ? enemyLabel(enemy) : 'Your own enemy'}
      </ItemHead>
      <TierPicker key={enemy.id} name={enemy.name} rank={enemy.rank}
        art={rank => resolveEnemyArt(enemyArtKey(enemy), rank)}
        save={rank => applyOperations([{ type: 'setScores', skills: [], enemies: [{ enemyId: enemy.id, rank: rank as EnemyRank }] }])}
        words={
          <RosterText key={`text-${enemy.id}`} targetKind="enemy" id={enemy.id} name={enemy.name} own={enemy.playerText}
            description={enemy.desc} custom={!enemy.creatureKey} sensitive={enemy.sensitive} flushRef={flushRef} more={() => minionOps(enemy, minionDraft)} />
        }
        after={
          <>
            <Minions enemy={enemy} draft={minionDraft} onDraft={setMinionDraft} />
            <div className="cs-tier-actions">
              <strong>HP: {enemy.hp} / 100</strong>
              <meter min={0} max={100} value={enemy.hp} aria-label="Enemy HP" />
              <button type="button" className="cs-btn" onClick={() => hitEnemy(enemy.id, -20)}>
                Strike -20 HP
              </button>
              <button type="button" className="cs-btn" onClick={() => hitEnemy(enemy.id, -10)}>
                Strike -10 HP
              </button>
              <button type="button" className="cs-btn" onClick={() => hitEnemy(enemy.id, 15)}>
                Mend +15 HP
              </button>
            </div>

            <p className="cs-muted" style={{ margin: 0, fontSize: textSize('1rem') }}>
              At 0 HP it drops one rank.
            </p>

            {saved?.desc && saved.desc !== enemy.desc && !original.skills.some(s => s.id === 'steve-skill-barbarian') && (
              <DetailPopout label="Sheet notes" title={`${enemy.name} sheet notes`} sensitive={enemy.sensitive}>
                <p className="cs-detail-popout-notes">{saved.desc}</p>
              </DetailPopout>
            )}
            <ThisIsOff item="enemy" id={enemy.id} name={enemy.name} />
            {(enemy.counter || counterSkills.length > 0) && (
              <section className="cs-item-counters">
                <h3>Counters</h3>
                {enemy.counter && (
                  <p>
                    <strong>{support ? 'Support' : 'Counter'}{counterClass && ' · ' + counterClass}</strong> · {enemy.counter}
                  </p>
                )}
                <CounterList onOpen={onOpen} items={counterSkills.map((s) => (
                  { target: { kind: 'skill', id: s.id }, id: s.id, name: s.name, kind: s.classArtKey ? s.className : undefined, art: resolveSkillArt(s.classArtKey, getBeltProgress(s.mastery).belt.index), sensitive: s.sensitive }
                ))} />
              </section>
            )}
            <div className="cs-tier-actions">
              <SensitiveToggle on={!!enemy.sensitive} about={enemy.playerText?.name ?? enemy.name} onToggle={() => applyOperations([{ type: 'toggleSensitive', targetKind: 'enemy', id: enemy.id }])} />
              <RemoveRow kind="enemy" id={enemy.id} flushRef={flushRef} onClose={onClose} />
            </div>
          </>
        }>
        <span className="cs-tier-actions" style={{ color: ELEMENT_COLORS[enemy.element], textTransform: 'capitalize' }}>
          <img src={ELEMENT_ART[enemy.element]} alt="" width={28} height={28} />
          {enemy.element}
        </span>
      </TierPicker>
    </>
  );
}

type QuestForm = {
  title: string; kind: QuestKind; priority: 1 | 2 | 3 | 4 | 5; xpReward: number; dueTime: string;
  notifyReminder: boolean; gcalKeyword: string; nextStep: string; doneWhen: string;
  whyItMatters: string; why: string; notes: string; steps: QuestStep[]; daysOfWeek: number[];
};

const questForm = (q: Quest): QuestForm => ({
  title: q.title, kind: q.kind, priority: q.priority, xpReward: q.xpReward,
  dueTime: q.dueTime ?? '', notifyReminder: remindsFor(q), gcalKeyword: q.gcalKeyword ?? '',
  nextStep: q.nextStep ?? '', doneWhen: q.doneWhen ?? '', whyItMatters: q.whyItMatters ?? '',
  why: q.why ?? '', notes: q.notes ?? '', steps: q.steps ?? [], daysOfWeek: q.daysOfWeek ?? [],
});

const QUEST_HEAD: Record<QuestKind, string> = { main: 'Main quest', side: 'Side quest', regular: 'Regular quest' };

/** A link being typed; `was` is the address of the link it replaces. */
type LinkDraft = { label: string; url: string; was?: string };
const NO_LINK: LinkDraft = { label: '', url: '' };

/** The links with the typed one added or replaced, or null while it is not a safe web address. */
function linksWith(links: QuestLink[], { label, url, was }: LinkDraft): QuestLink[] | null {
  if (!url.trim()) return null;
  const full = /^[a-z][a-z\d+.-]*:/i.test(url.trim()) ? url.trim() : `https://${url.trim()}`;
  const typed = sanitizeQuestLinks([{ url: full, label: label.trim() || full.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60) }]);
  if (!typed) return null;
  if (links.some((l) => l.url === was)) return links.map((l) => (l.url === was ? typed[0] : l));
  return links.length < 5 ? [...links, ...typed] : null;
}

function LinksEditor({ links, draft, onDraft, onSave }: {
  links: QuestLink[]; draft: LinkDraft; onDraft: (draft: LinkDraft) => void; onSave: (links: QuestLink[]) => void;
}) {
  const next = linksWith(links, draft);
  const full = links.length >= 5 && !draft.was;
  const add = () => { if (next) { onSave(next); onDraft(NO_LINK); } };
  const enter = (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); add(); } };
  return (
    <>
      {links.map((l) => (
        <div key={l.url} className="cs-item-more">
          <QuestLinks links={[l]} />
          <button type="button" className="cs-btn" aria-label={`Edit link ${l.label}`} onClick={() => onDraft({ ...l, was: l.url })}>Edit</button>
          <button type="button" className="cs-btn" aria-label={`Remove link ${l.label}`} onClick={() => onSave(links.filter((x) => x.url !== l.url))}>Remove</button>
        </div>
      ))}
      {full ? <p className="cs-muted" style={{ margin: 0 }}>Five links is the most a quest can hold.</p> : (
        <>
          <label style={{ display: 'grid', gap: '0.2rem' }}>
            <span>Link name</span>
            <input className="cs-input" type="text" maxLength={60} value={draft.label} onKeyDown={enter} onChange={(e) => onDraft({ ...draft, label: e.target.value })} />
          </label>
          <label style={{ display: 'grid', gap: '0.2rem' }}>
            <span>Web address</span>
            <input className="cs-input" type="text" inputMode="url" autoCapitalize="none" value={draft.url} onKeyDown={enter} onChange={(e) => onDraft({ ...draft, url: e.target.value })} />
          </label>
          {draft.url.trim() && !next ? <p className="cs-muted" role="status" style={{ margin: 0 }}>That is not a web address CS can open. It should look like example.com.</p> : null}
          <button type="button" className="cs-btn cs-btn-gold" disabled={!next} onClick={add}>{draft.was ? 'Save link' : 'Add link'}</button>
        </>
      )}
    </>
  );
}

function QuestDetail({ questId, onClose, flushRef }: { questId: string; onClose: () => void; flushRef: FlushRef }) {
  const {
    sheet,
    todayIso,
    setQuestOutcome,
    shiftQuestOccurrence,
    applyOperations,
  } = useSheetStore();

  const quest = sheet.quests.find((q) => q.id === questId);
  const [logDate, setLogDate] = useState(todayIso);
  const moves = Object.entries(quest?.dateOverrides ?? {}).filter(([from, to]) => (to === 'skip' ? from : to) >= todayIso);
  const [title, setTitle] = useState(quest?.title ?? '');
  const [kind, setKind] = useState<QuestKind>(quest?.kind ?? 'side');
  const [priority, setPriority] = useState<1 | 2 | 3 | 4 | 5>(quest?.priority ?? 3);
  const [xpReward, setXpReward] = useState(quest?.xpReward ?? 20);
  const [dueTime, setDueTime] = useState(quest?.dueTime ?? '');
  const [notifyReminder, setNotifyReminder] = useState(quest ? remindsFor(quest) : true);
  const [gcalKeyword, setGcalKeyword] = useState(quest?.gcalKeyword ?? '');
  const [nextStep, setNextStep] = useState(quest?.nextStep ?? '');
  const [doneWhen, setDoneWhen] = useState(quest?.doneWhen ?? '');
  const [whyItMatters, setWhyItMatters] = useState(quest?.whyItMatters ?? '');
  const [why, setWhy] = useState(quest?.why ?? '');
  const [notes, setNotes] = useState(quest?.notes ?? '');
  const [linkDraft, setLinkDraft] = useState<LinkDraft>(NO_LINK);
  const [steps, setSteps] = useState<QuestStep[]>(quest?.steps ?? []);
  const [newStep, setNewStep] = useState('');
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>(quest?.daysOfWeek ?? []);

  const form: QuestForm = { title, kind, priority, xpReward, dueTime, notifyReminder, gcalKeyword, nextStep, doneWhen, whyItMatters, why, notes, steps, daysOfWeek };
  /** CS-5: the stored values the form last adopted, so a field typed since then counts as dirty. */
  const synced = useRef<{ id: string; form: QuestForm } | null>(quest ? { id: quest.id, form: questForm(quest) } : null);

  // CS-5: an unrelated store update (Pin, Sensitive, outcome, sync) must not wipe typed text.
  // Clean fields adopt the stored value; dirty ones keep the draft; a different quest resets all.
  useEffect(() => {
    if (!quest) return;
    const next = questForm(quest);
    const prev = synced.current;
    synced.current = { id: quest.id, form: next };
    const adopt = <K extends keyof QuestForm>(key: K, set: (v: QuestForm[K]) => void) => {
      if (!prev || prev.id !== quest.id || JSON.stringify(form[key]) === JSON.stringify(prev.form[key])) set(next[key]);
    };
    adopt('title', setTitle);
    adopt('kind', setKind);
    adopt('priority', setPriority);
    adopt('xpReward', setXpReward);
    adopt('dueTime', setDueTime);
    adopt('notifyReminder', setNotifyReminder);
    adopt('gcalKeyword', setGcalKeyword);
    adopt('nextStep', setNextStep);
    adopt('doneWhen', setDoneWhen);
    adopt('whyItMatters', setWhyItMatters);
    adopt('why', setWhy);
    adopt('notes', setNotes);
    adopt('steps', setSteps);
    adopt('daysOfWeek', setDaysOfWeek);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on store changes only; reads the form as rendered.
  }, [quest]);

  if (!quest) return null;

  const doneOnLogDate = quest.completedDates.includes(logDate);
  const logOutcome = quest.completionStatus?.[logDate];
  const tomorrowIso = addDaysIso(todayIso, 1);

  const toggleDay = (d: number) => {
    setDaysOfWeek((prev) =>
      prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => a - b),
    );
  };

  // A cleared box is sent as empty: a missing field would be dropped on the way to other devices.
  const formPatch = (v: QuestForm) => ({
    title: v.title.trim() || quest.title,
    kind: v.kind,
    priority: v.priority,
    xpReward: Math.max(0, v.xpReward),
    dueTime: v.dueTime,
    notifyReminder: v.dueTime ? v.notifyReminder : false,
    gcalKeyword: v.gcalKeyword.trim(),
    nextStep: v.nextStep.trim(),
    doneWhen: v.doneWhen.trim(),
    whyItMatters: v.whyItMatters.trim(),
    why: v.why.trim(),
    notes: v.notes.trim(),
    steps: v.steps,
    daysOfWeek: v.daysOfWeek,
  });

  flushRef.current = () => {
    // A step typed but not entered yet counts: Save and Close must not drop it.
    const typedStep = newStep.trim();
    const withStep = typedStep ? { ...form, steps: [...steps, { id: makeId('step'), text: typedStep, done: false }] } : form;
    const links = linksWith(quest.links ?? [], linkDraft);
    const patch = { ...changedOnly(formPatch(withStep), formPatch(questForm(quest))), ...(links ? { links } : {}) };
    if (Object.keys(patch).length > 0) applyOperations([{ type: 'updateQuest', questId: quest.id, patch }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onClose();
  };

  return (
    // Field values are not text nodes, so Hiding sensitive needs the explicit mark (CS-48).
    <form className="cs-quest-editor" onSubmit={handleSave} data-sensitive={quest.sensitive ? '' : undefined} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      <ItemHead onClose={onClose}>{QUEST_HEAD[quest.kind]}</ItemHead>
      <div className="cs-item-columns">
        <div className="cs-item-who">
          <ItemWords name={title} onName={setTitle} nameLabel="Title" description={notes} onDescription={setNotes}
            placeholder="Add a description" sensitive={quest.sensitive} />
          <div className="cs-item-more">
            <button
              type="button"
              className="cs-btn cs-btn-emerald"
              aria-label={`Complete ${quest.title}`}
              onClick={() => {
                setQuestOutcome(quest.id, 'on_time', completionDate(quest, todayIso));
                onClose();
              }}
            >
              ✓ Complete
            </button>
            <QuestDueInput quest={quest} occurrenceIso={todayIso} variant="field" />
          </div>
          {/* CS-185: the Quest shows its shared kind or motif art, as on the board. */}
          <img className="cs-portrait-frame cs-detail-art cs-quest-art cs-item-picture" src={questArtwork(quest.title, QUEST_KIND_META[quest.kind].icon)} alt="" />
        </div>
        <div className="cs-item-rest">
          <ThisIsOff item="quest" id={quest.id} name={quest.title} />

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Next Step</span>
            <input className="cs-input" type="text" value={nextStep} onChange={(e) => setNextStep(e.target.value)} />
          </label>

          <div className="cs-quest-steps">
            <span className="cs-muted">Steps</span>
            {steps.map((st) => (
              <div key={st.id} className={`cs-quest-step ${st.done ? 'is-done' : ''}`}>
                <input
                  type="checkbox"
                  checked={st.done}
                  aria-label={`Step done: ${st.text}`}
                  onChange={() =>
                    setSteps((prev) => prev.map((x) => (x.id === st.id ? { ...x, done: !x.done } : x)))
                  }
                />
                <input
                  className="cs-input"
                  type="text"
                  value={st.text}
                  aria-label="Step text"
                  onChange={(e) =>
                    setSteps((prev) => prev.map((x) => (x.id === st.id ? { ...x, text: e.target.value } : x)))
                  }
                />
                <button
                  type="button"
                  className="cs-mini-btn"
                  aria-label={`Remove step ${st.text}`}
                  onClick={() => setSteps((prev) => prev.filter((x) => x.id !== st.id))}
                >
                  ✕
                </button>
              </div>
            ))}
            <input
              className="cs-input"
              type="text"
              value={newStep}
              placeholder="+ Add a step and press Enter"
              aria-label="New step"
              onChange={(e) => setNewStep(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const text = newStep.trim();
                if (!text) return;
                setSteps((prev) => [...prev, { id: makeId('step'), text, done: false }]);
                setNewStep('');
              }}
            />
          </div>

          {quest.links?.length ? <QuestLinks links={quest.links} /> : null}

          {/* The few things used daily stay on the page; everything else is one tap away. */}
          <div className="cs-item-more">
          <DetailPopout label="History and other days" title="History and other days" sensitive={quest.sensitive}>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
              <input
                className="cs-input"
                type="date"
                aria-label="Outcome date"
                value={logDate}
                onChange={(e) => setLogDate(e.target.value || todayIso)}
              />
              <button
                type="button"
                className={`cs-btn ${logOutcome === 'on_time' || (doneOnLogDate && !logOutcome) ? 'cs-btn-emerald' : ''}`}
                onClick={() => setQuestOutcome(quest.id, 'on_time', logDate)}
              >
                On time
              </button>
              <button
                type="button"
                className={`cs-btn ${logOutcome === 'late' ? 'cs-btn-active' : ''}`}
                onClick={() => setQuestOutcome(quest.id, 'late', logDate)}
              >
                Late
              </button>
              <button
                type="button"
                className={`cs-btn ${logOutcome === 'missed' ? 'cs-btn-danger' : ''}`}
                onClick={() => setQuestOutcome(quest.id, 'missed', logDate)}
              >
                Didn&apos;t do
              </button>
              {(doneOnLogDate || logOutcome) && (
                <button
                  type="button"
                  className="cs-btn"
                  onClick={() => setQuestOutcome(quest.id, 'clear', logDate)}
                >
                  Clear
                </button>
              )}
              <button
                type="button"
                className="cs-btn"
                onClick={() => shiftQuestOccurrence(quest.id, logDate, tomorrowIso)}
              >
                Move to tomorrow
              </button>
              {/* A one-off has no next time to skip to. */}
              {questDueField(quest) !== 'dueDate' && (
                <button
                  type="button"
                  className="cs-btn"
                  onClick={() => shiftQuestOccurrence(quest.id, logDate, 'skip')}
                >
                  Skip this time
                </button>
              )}
            </div>

            {quest.kind === 'regular' && (
              <QuestInsightsPanel
                quest={quest}
                checkInHistory={sheet.checkInHistory}
                todayIso={todayIso}
                selectedDateIso={logDate}
                onSelectDate={setLogDate}
              />
            )}
            {/* A regular quest's history panel already shows its total. */}
            {quest.kind !== 'regular' && quest.completedDates.length > 0 && <div className="cs-muted">Completed {quest.completedDates.length}×</div>}
            {moves.length > 0 && (
              <div className="cs-muted">{moves.map(([from, to]) => (to === 'skip' ? `${dayName(from)} is skipped` : `${dayName(from)} is moved to ${dayName(to)}`)).join('. ')}.</div>
            )}
          </DetailPopout>

          <DetailPopout label={quest.links?.length ? 'Edit links' : 'Add a link'} title="Links" sensitive={quest.sensitive}>
            <LinksEditor links={quest.links ?? []} draft={linkDraft} onDraft={setLinkDraft}
              onSave={(links) => applyOperations([{ type: 'updateQuest', questId: quest.id, patch: { links } }])} />
          </DetailPopout>

          <DetailPopout label="Schedule & priority" title="Schedule & priority" sensitive={quest.sensitive}>
            <div className="cs-schedule-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.4rem' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span className="cs-muted">Kind</span>
                <select className="cs-select" value={kind} onChange={(e) => setKind(e.target.value as QuestKind)}>
                  <option value="main">Main</option>
                  <option value="side">Side</option>
                  <option value="regular">Regular</option>
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span className="cs-muted">Priority</span>
                <select
                  className="cs-select"
                  value={priority}
                  onChange={(e) => setPriority(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}
                >
                  {[1, 2, 3, 4, 5].map((p) => (
                    <option key={p} value={p}>
                      P{p}
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span className="cs-muted">XP</span>
                <input
                  className="cs-input"
                  type="number"
                  min={0}
                  max={500}
                  value={xpReward}
                  onChange={(e) => setXpReward(Number(e.target.value))}
                />
              </label>
            </div>

            <div className="cs-schedule-fields" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem' }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span className="cs-muted">Due Time</span>
                <input className="cs-input" type="time" value={dueTime} onChange={(e) => setDueTime(e.target.value)} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
                <span className="cs-muted">GCal Keyword</span>
                <input
                  className="cs-input"
                  type="text"
                  value={gcalKeyword}
                  onChange={(e) => setGcalKeyword(e.target.value)}
                  placeholder="e.g. Dentist"
                />
              </label>
            </div>

            {dueTime ? (
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', fontSize: textSize('1rem') }}>
                <input
                  type="checkbox"
                  checked={notifyReminder}
                  onChange={(e) => setNotifyReminder(e.target.checked)}
                />
                <span>Remind me at {dueTime}{isNativeApp() ? '' : ', while this page is open'}</span>
              </label>
            ) : null}

            <div>
              <div className="cs-muted" style={{ marginBottom: '0.25rem' }}>Schedule Weekdays</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.25rem' }}>
                {WEEKDAY_SHORT.map((lbl, idx) => (
                  <button
                    key={lbl}
                    type="button"
                    className={`cs-btn ${daysOfWeek.includes(idx) ? 'cs-btn-active' : ''}`}
                    aria-pressed={daysOfWeek.includes(idx)}
                    onClick={() => toggleDay(idx)}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

          </DetailPopout>

          <DetailPopout label="Purpose & completion criteria" title="Purpose & completion criteria" sensitive={quest.sensitive}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <span className="cs-muted">Why (one line on the dashboard)</span>
              <input className="cs-input" type="text" value={why} onChange={(e) => setWhy(e.target.value)} />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <span className="cs-muted">Done When</span>
              <input className="cs-input" type="text" value={doneWhen} onChange={(e) => setDoneWhen(e.target.value)} />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
              <span className="cs-muted">Why It Matters</span>
              <textarea
                className="cs-textarea"
                rows={2}
                value={whyItMatters}
                onChange={(e) => setWhyItMatters(e.target.value)}
              />
            </label>
          </DetailPopout>
          </div>

          <div className="cs-item-more">
            <PinButton on={!!quest.pinned} kind="quest" id={quest.id} />
            <SensitiveToggle on={!!quest.sensitive} about={`${quest.title} ${quest.nextStep ?? ''}`} onToggle={() => applyOperations([{ type: 'toggleSensitive', targetKind: 'quest', id: quest.id }])} />
          {/* CS-66: a dropped Quest goes to the bin in the Character Sheet overview, where it can be restored. */}
          <button
            type="button"
            className="cs-btn cs-btn-danger"
            onClick={() => {
              // Save what was typed first, so putting it back from the bin brings that too.
              flushRef.current?.();
              flushRef.current = null;
              applyOperations([{ type: 'removeQuest', questId: quest.id }]);
              onClose();
            }}
          >
            Move to bin
          </button>
          </div>
        </div>
      </div>
      <div className="cs-item-foot">
        <button type="submit" className="cs-btn cs-btn-gold">
          Save
        </button>
      </div>
    </form>
  );
}

function MainQuestDetail({ onClose, flushRef }: { onClose: () => void; flushRef: FlushRef }) {
  const { sheet, applyOperations } = useSheetStore();
  const mq = sheet.mainQuest;
  const stored = {
    title: mq.title, description: mq.description ?? '', progress: mq.progress, nextStep: mq.nextStep ?? '', doneWhen: mq.doneWhen ?? '', whyItMatters: mq.whyItMatters ?? '',
  };
  // CS-5: only typed fields are held here, so a sync refreshes the rest and never wipes typed words.
  const [typed, setTyped] = useState<Partial<typeof stored>>({});
  const form = { ...stored, ...typed };
  const { title, description, progress, nextStep, doneWhen, whyItMatters } = form;
  const type = (patch: Partial<typeof stored>) => setTyped((t) => ({ ...t, ...patch }));

  const formPatch = (v: typeof stored) => ({
    title: v.title.trim() || mq.title,
    progress: Math.max(0, Math.min(100, Math.round(v.progress))),
    description: v.description.trim(),
    nextStep: v.nextStep.trim(),
    doneWhen: v.doneWhen.trim(),
    whyItMatters: v.whyItMatters.trim(),
  });

  flushRef.current = () => {
    const patch = changedOnly(formPatch(form), formPatch(stored));
    if (Object.keys(patch).length > 0) applyOperations([{ type: 'updateMainQuest', patch }]);
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    onClose();
  };

  return (
    <form className="cs-quest-editor" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
      <ItemHead onClose={onClose}>Main Quest</ItemHead>
      <div className="cs-item-columns">
        <div className="cs-item-who">
          <ItemWords name={title} onName={(text) => type({ title: text })} nameLabel="Title"
            description={description} onDescription={(text) => type({ description: text })} placeholder="Say what this quest is about" />
          <img className="cs-portrait-frame cs-detail-art cs-quest-art cs-item-picture" src={QUEST_KIND_META.main.icon} alt="" />
        </div>
        <div className="cs-item-rest">

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Progress ({progress}%)</span>
            <input
              type="range"
              min={0}
              max={100}
              value={progress}
              onChange={(e) => type({ progress: Number(e.target.value) })}
              style={{ accentColor: 'var(--cs-quest-gold)' }}
            />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Next Step</span>
            <input className="cs-input" type="text" value={nextStep} onChange={(e) => type({ nextStep: e.target.value })} />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Done When</span>
            <input className="cs-input" type="text" value={doneWhen} onChange={(e) => type({ doneWhen: e.target.value })} />
          </label>

          <label style={{ display: 'flex', flexDirection: 'column', gap: '0.2rem' }}>
            <span className="cs-muted">Why It Matters</span>
            <textarea
              className="cs-textarea"
              rows={2}
              value={whyItMatters}
              onChange={(e) => type({ whyItMatters: e.target.value })}
            />
          </label>

        </div>
      </div>
      <div className="cs-item-foot">
        <button type="submit" className="cs-btn cs-btn-gold">
          Save Main Quest
        </button>
      </div>
    </form>
  );
}
