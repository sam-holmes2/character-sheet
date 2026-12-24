import { useMemo, useState, type ReactNode } from 'react';
import { makeId } from '../../domain/actions';
import type { Achievement, EarnedTitle, SheetOperation } from '../../domain/types';
import { ItemDialog, ItemHead, ItemWords } from '../components/ItemPage';
import { dropDraft, useKeptDraft } from '../useKeptDraft';
import { useCloseSaveUndo } from './useCloseSaveUndo';
import { useSheetStore } from '../../state/useSheetStore';
import { SHARED_EXAMPLES } from '../../domain/sharedExamples';
import { ExamplePicks } from '../components/ExamplePicks';
import { dateLabel } from '../../domain/lifeTimeline';
import { RETIRED_STOCK_TITLES } from '../../domain/catalogue';
import { useEscapeClose } from '../components/useEscapeClose';

// CS-452: every control and earned title reads at 16px with a 44px target (CS-450 trial). Inline, so it
// outranks the phone backdrop's 40px button rule without touching other modals.
const READ_CONTROL = { fontSize: '16px', minHeight: '44px', minWidth: '44px', padding: '0.3rem 0.75rem' } as const;
/** CS-481: row buttons wrap inside narrow rows instead of widening them (CS-480 trial). */
const ROW_CONTROL = { ...READ_CONTROL, whiteSpace: 'normal', maxWidth: '100%' } as const;

interface AchievementsModalProps {
  open: boolean;
  onClose: () => void;
}

type Selected = { kind: 'achievement'; item?: Achievement } | { kind: 'title'; item?: EarnedTitle };

/** What it took, never how it turned out. 1 comes first in the list. */
const TOOK = ['The most', 'A lot', 'Some', 'A little'];
const isDay = (date: string) => /^\d{4}-\d{2}-\d{2}/.test(date);

/** Add, change or remove one achievement or title by hand. Closing a changed one saves it, with Undo. */
function EarnedEditor({ selected, todayIso, onClose, onAnnounce }: {
  selected: Selected; todayIso: string; onClose: () => void; onAnnounce: (text: string) => void;
}) {
  const { applyOperations } = useSheetStore();
  const { kind, item } = selected;
  const draftKey = `${kind}:${item?.id ?? 'new'}`;
  const saved = kind === 'title'
    ? { name: selected.item?.name ?? '', description: selected.item?.why ?? '', date: '', took: 0 }
    : { name: selected.item?.title ?? '', description: selected.item?.description ?? '', date: selected.item ? selected.item.date ?? '' : todayIso, took: selected.item?.importance ?? 0 };
  const [draft, setDraft] = useKeptDraft(draftKey, saved);
  const name = draft.name.trim();
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);

  const save = () => {
    if (!name) return;
    dropDraft(draftKey);
    if (!item || changed) {
      const id = item?.id ?? makeId(kind);
      const description = draft.description.trim();
      const ops: SheetOperation[] = kind === 'title'
        ? [
            { type: 'upsertTitle', title: { source: 'Added by hand', earnedAt: todayIso, ...selected.item, id, name, why: description } },
            ...(item ? [] : [{ type: 'wearTitle' as const, titleId: id }]),
          ]
        : [{ type: 'upsertAchievement', achievement: { id, title: name, description: description || undefined, date: draft.date || undefined, importance: draft.took || undefined } }];
      if (item) onAnnounce(`Saved ${name}`);
      applyOperations(ops);
    }
    onClose();
  };
  /** A new one that was not saved keeps its words for next time. */
  const close = () => {
    if (item && changed && name) save();
    else {
      if (!changed) dropDraft(draftKey);
      onClose();
    }
  };

  let fields: ReactNode = null;
  if (kind === 'achievement') {
    fields = (
      <div className="cs-item-fields">
        <label>
          Date
          <input className="cs-input" type="date" value={isDay(draft.date) ? draft.date.slice(0, 10) : ''} onChange={(e) => setDraft({ date: e.target.value })} />
          {draft.date && !isDay(draft.date) ? <span className="cs-muted">Saved as {draft.date}</span> : null}
        </label>
        <label>
          Effort and courage it took
          <select className="cs-select" value={draft.took} onChange={(e) => setDraft({ took: Number(e.target.value) })}>
            <option value={0}>Not set</option>
            {TOOK.map((text, i) => <option key={text} value={i + 1}>{text}</option>)}
            {draft.took > TOOK.length ? <option value={draft.took}>Number {draft.took} in your list</option> : null}
          </select>
        </label>
      </div>
    );
  }

  return (
    <ItemDialog label={`${kind} details`} onClose={close}>
      <ItemHead onClose={close}>{kind === 'title' ? 'Title' : 'Achievement'}</ItemHead>
      <ItemWords name={draft.name} onName={(text) => setDraft({ name: text })} autoFocus={!item}
        description={draft.description} onDescription={(text) => setDraft({ description: text })}
        placeholder={kind === 'title' ? 'How you earned it' : 'What you did, and what it took'} />
      {fields}
      <div className="cs-item-more">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!name} onClick={save}>{item ? 'Save' : kind === 'title' ? 'Add and wear it' : 'Add'}</button>
        {item ? (
          <button type="button" className="cs-btn cs-btn-danger" onClick={() => {
            dropDraft(draftKey);
            onAnnounce(`Removed ${saved.name}`);
            applyOperations([{ type: 'removeRow', targetKind: kind, id: item.id }]);
            onClose();
          }}>
            Remove
          </button>
        ) : null}
      </div>
    </ItemDialog>
  );
}

export function AchievementsModal({ open, onClose }: AchievementsModalProps) {
  const { sheet, todayIso, applyOperations } = useSheetStore();
  const [selected, setSelected] = useState<Selected | null>(null);
  const { announce, node: undoNotice } = useCloseSaveUndo();
  const [sortBy, setSortBy] = useState<'importance' | 'date'>('importance');

  useEscapeClose(open, onClose);

  const sortedAchievements = useMemo(() => {
    const items = [...sheet.achievements];
    return items.sort((a, b) => {
      if (sortBy === 'importance') {
        const featDiff = (b.featured ? 1 : 0) - (a.featured ? 1 : 0);
        if (featDiff !== 0) return featDiff;
        const impA = a.importance ?? 999;
        const impB = b.importance ?? 999;
        if (impA !== impB) return impA - impB;
      }
      return (b.date ?? '').localeCompare(a.date ?? '');
    });
  }, [sheet.achievements, sortBy]);

  // CS-149: an archived stock class title is not offered. The worn title and saved list stay as they are.
  const titles = useMemo(() => {
    const active = new Set(sheet.skills.map((s) => s.className));
    return sheet.titles.filter((t) => !RETIRED_STOCK_TITLES.includes(t) || active.has(t));
  }, [sheet.skills, sheet.titles]);

  if (!open) return undoNotice;

  return (
    <div
      className="cs-backdrop is-center"
      role="dialog"
      aria-modal="true"
      aria-label="Achievements and Titles"
      onClick={onClose}
    >
      <div className="cs-modal cs-modal-wide" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <span className="cs-trophy-art" aria-hidden="true" />
          <strong style={{ flex: 1, color: 'var(--cs-quest-gold)', fontFamily: 'var(--cs-font-display)', fontSize: '1.05rem' }}>
            Achievements
          </strong>
          <button type="button" className="cs-btn" style={READ_CONTROL} onClick={onClose}>
            Close
          </button>
        </div>

        <section
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '0.45rem',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 'max(16px, 1rem)', color: 'var(--cs-brass)' }}>
              Title
            </strong>
            <select
              className="cs-select"
              aria-label="Select active title"
              style={{ ...READ_CONTROL, maxWidth: '100%' }}
              value={sheet.title}
              onChange={(e) => applyOperations([{ type: 'setTitle', title: e.target.value }])}
            >
              <option value="">None</option>
              {sheet.title && RETIRED_STOCK_TITLES.includes(sheet.title) && !titles.includes(sheet.title) && (
                <option value={sheet.title} disabled hidden>Archived title</option>
              )}
              {titles.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
          {(sheet.earnedTitles ?? []).length > 0 && (
            <div
              className="cs-earned-titles"
              aria-label="Earned titles"
              style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(200px, 100%), 1fr))' }}
            >
              {(sheet.earnedTitles ?? []).map((t) => {
                const worn = sheet.wornTitleId === t.id;
                return (
                  <div key={t.id} className="cs-earned-title-row">
                  <button
                    type="button"
                    className={`cs-earned-title ${worn ? 'is-worn' : ''}`}
                    aria-pressed={worn}
                    style={{ minHeight: '44px' }}
                    onClick={() => applyOperations([{ type: 'wearTitle', titleId: worn ? null : t.id }])}
                  >
                    <strong style={{ fontSize: '16px' }}>{t.name}</strong>
                    <span style={{ fontSize: '16px' }}>{t.why}</span>
                  </button>
                  <button type="button" className="cs-btn" style={READ_CONTROL} aria-label={`Edit title ${t.name}`} onClick={() => setSelected({ kind: 'title', item: t })}>Edit</button>
                  </div>
                );
              })}
            </div>
          )}
          <button type="button" className="cs-btn" style={{ ...READ_CONTROL, alignSelf: 'flex-start' }} onClick={() => setSelected({ kind: 'title' })}>Add your own title</button>
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 'max(16px, 1rem)', color: 'var(--cs-brass)' }}>
              Earned
            </strong>
            <div style={{ display: sheet.achievements.length > 1 ? 'flex' : 'none', flexWrap: 'wrap', gap: '0.3rem' }}>
              <button
                type="button"
                className={`cs-btn ${sortBy === 'importance' ? 'cs-btn-gold' : ''}`}
                style={READ_CONTROL}
                onClick={() => setSortBy('importance')}
              >
                Top
              </button>
              <button
                type="button"
                className={`cs-btn ${sortBy === 'date' ? 'cs-btn-gold' : ''}`}
                style={READ_CONTROL}
                onClick={() => setSortBy('date')}
              >
                Newest
              </button>
            </div>
          </div>

          <button type="button" className="cs-btn" style={{ ...READ_CONTROL, alignSelf: 'flex-start' }} onClick={() => setSelected({ kind: 'achievement' })}>Add an achievement</button>

          {sortedAchievements.length === 0 ? (
            <p className="cs-muted" style={{ margin: '0.25rem 0' }}>
              Finish a quest or tell your sheet about something you are proud of.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {sortedAchievements.map((ach) => (
                <div
                  key={ach.id}
                  className="cs-achievement-row"
                  style={{
                    overflowWrap: 'anywhere',
                    padding: '0.52rem 0.68rem',
                    background: 'rgba(19, 13, 9, 0.58)',
                    border: ach.featured
                      ? '1px solid rgba(240, 200, 64, 0.55)'
                      : '1px solid var(--cs-border)',
                    borderLeft: ach.featured ? '3px solid var(--cs-quest-gold)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <button type="button" className="cs-achievement-open" onClick={() => setSelected({ kind: 'achievement', item: ach })}
                      style={{ fontSize: 'max(16px, 1rem)', fontWeight: 700, color: ach.featured ? 'var(--cs-quest-gold)' : 'var(--cs-ink)' }}>
                      {ach.title}
                    </button>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span className="cs-muted" style={{ fontSize: 'max(16px, 1rem)' }}>
                        {dateLabel(ach.date)}
                      </span>
                      <button
                        type="button"
                        className={`cs-btn ${ach.featured ? 'cs-btn-gold' : ''}`}
                        style={ROW_CONTROL}
                        aria-label={`Show ${ach.title} under your name`}
                        aria-pressed={Boolean(ach.featured)}
                        onClick={() =>
                          applyOperations([{ type: 'setFeaturedAchievement', achievementId: ach.id }])
                        }
                      >
                        {ach.featured ? '★' : '☆'}
                      </button>
                    </div>
                  </div>
                  {ach.description && (
                    <div className="cs-muted" style={{ fontSize: '1.125rem', lineHeight: 1.4, marginTop: '0.18rem' }}>
                      {ach.description}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <ExamplePicks names={SHARED_EXAMPLES.achievements} taken={sheet.achievements.map((a) => a.title)}
            onPick={(title) => applyOperations([{ type: 'upsertAchievement', achievement: { id: makeId('ach'), title } }])} />
        </section>
      </div>
      {selected ? (
        <EarnedEditor key={`${selected.kind}:${selected.item?.id ?? 'new'}`} selected={selected} todayIso={todayIso}
          onClose={() => setSelected(null)} onAnnounce={announce} />
      ) : null}
      {undoNotice}
    </div>
  );
}
