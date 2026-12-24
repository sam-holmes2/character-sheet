import { useEffect, useRef, useState } from 'react';
import { textSize } from '../textSize';
import { ALLY_ART, ALLY_PICKER_KEYS, displayedAllyKey, getAllyArt } from '../../assets/allyArt';
import { SHARED_EXAMPLES } from '../../domain/sharedExamples';
import { dateLabel } from '../../domain/lifeTimeline';
import { ExamplePicks } from '../components/ExamplePicks';
import type { AllyEntry } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { ItemHead, ItemWords } from '../components/ItemPage';
import { EditorPopout } from '../components/EditorPopout';
import { useCloseSaveUndo } from './useCloseSaveUndo';
import { dropDraft, keepDraft, readDraft } from '../useKeptDraft';

/** A picture that makes no guess about who the person is; changed with Edit. */
const PICTURE_FOR: Partial<Record<string, string>> = { 'A pet': 'DogGolden', 'A favourite place': 'WarmMug', 'A keepsake': 'legacy-book-grounded-v5', 'A family member': 'SharedMeal' };

function formatArtLabel(key: string): string {
  const label = ALLY_ART[key]?.label;
  if (label) return label;
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .replace(/\b(Corrected|Square)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const NEW_ALLY = 'ally:new';
interface NewAlly {
  artKey: string;
  name: string;
  description: string;
  meaningfulDate: string;
}

export function AlliesView() {
  const {
    sheet,
    todayIso,
    upsertAlly,
    removeAlly,
    togglePinAlly,
    equipHeaderScene,
  } = useSheetStore();

  const [modalOpen, setModalOpen] = useState(false);
  const [editingAlly, setEditingAlly] = useState<AllyEntry | null>(null);
  const [artKey, setArtKey] = useState<string>('DogGolden');
  const previewArt = getAllyArt(artKey);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [meaningfulDate, setMeaningfulDate] = useState('');
  const [artOpen, setArtOpen] = useState(false);
  // CS-386: the fields as an existing Ally opened, so an unchanged close saves nothing.
  const opened = useRef<string | null>(null);
  const [closeError, setCloseError] = useState('');
  const { announce, node: undoNotice } = useCloseSaveUndo();
  const draftKey = () => JSON.stringify([artKey, name.trim(), description.trim(), meaningfulDate.trim()]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        if (artOpen) setArtOpen(false);
        else dismissRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [modalOpen, artOpen]);

  const openAddModal = () => {
    opened.current = null;
    setCloseError('');
    setArtOpen(false);
    setEditingAlly(null);
    // What was typed before this closed by accident is still here.
    const was = readDraft<NewAlly>(NEW_ALLY);
    setArtKey(was?.artKey ?? 'DogGolden');
    setName(was?.name ?? '');
    setDescription(was?.description ?? '');
    setMeaningfulDate(was?.meaningfulDate ?? '');
    setModalOpen(true);
  };

  const openEditModal = (ally: AllyEntry) => {
    setArtOpen(false);
    setEditingAlly(ally);
    setArtKey(ally.artKey);
    setName(ally.name);
    setDescription(ally.description);
    setMeaningfulDate(ally.meaningfulDate ?? '');
    opened.current = JSON.stringify([ally.artKey, ally.name.trim(), ally.description.trim(), (ally.meaningfulDate ?? '').trim()]);
    setCloseError('');
    setModalOpen(true);
  };

  useEffect(() => {
    if (!modalOpen || editingAlly) return;
    if (name.trim() || description.trim() || meaningfulDate.trim()) keepDraft(NEW_ALLY, { artKey, name, description, meaningfulDate } satisfies NewAlly);
    else dropDraft(NEW_ALLY);
  }, [modalOpen, editingAlly, artKey, name, description, meaningfulDate]);

  /** Explicit Cancel: discard the draft. */
  const cancel = () => {
    if (!editingAlly) dropDraft(NEW_ALLY);
    setModalOpen(false);
  };

  const save = () => {
    const cleanName = name.trim();
    if (!cleanName) return;

    const cleanDate = meaningfulDate.trim();
    const resolvedKind = editingAlly?.kind ?? 'ally';
    upsertAlly({
      ...(editingAlly ? { id: editingAlly.id } : {}),
      name: cleanName,
      kind: resolvedKind,
      artKey,
      description: description.trim(),
      ...(cleanDate ? { meaningfulDate: cleanDate } : {}),
      pinnedToHeader: resolvedKind === 'scene' ? false : editingAlly?.pinnedToHeader,
      equippedScene: resolvedKind === 'scene' ? editingAlly?.equippedScene : false,
      claimedAt: editingAlly?.claimedAt ?? todayIso,
    });
    if (!editingAlly) dropDraft(NEW_ALLY);
    setModalOpen(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    save();
  };

  /**
   * CS-386: Escape or an outside click. A changed, valid existing Ally saves once with one Undo;
   * an unchanged one just closes, and so does a new one, which is still there next time; an invalid change stays open so nothing is lost.
   */
  const dismiss = () => {
    if (!editingAlly || opened.current === null || draftKey() === opened.current) {
      setModalOpen(false);
      return;
    }
    if (!name.trim()) {
      setCloseError('Add a name to save these changes, or Cancel to discard them.');
      return;
    }
    announce(`Saved ${name.trim()}`);
    save();
  };
  const dismissRef = useRef(dismiss);
  dismissRef.current = dismiss;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="cs-fullscreen-toolbar">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <button
            type="button"
            className="cs-btn cs-btn-gold"
            onClick={openAddModal}
          >
            + Add Ally
          </button>
        </div>
      </div>

      {sheet.allies.length === 0 ? (
        <div className="cs-panel">
          <p className="cs-muted" style={{ margin: 0 }}>
            Add a person, pet or keepsake that matters to you.
          </p>
        </div>
      ) : (
        <div
          className="cs-allies-grid"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: '0.65rem',
          }}
        >
          {sheet.allies.map((ally) => {
            const artUrl = getAllyArt(ally.artKey);
            const isScene = ally.kind === 'scene';

            return (
              <article
                key={ally.id}
                className="cs-ally-card"
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '0.5rem',
                  padding: '0.62rem',
                  background: 'rgba(19, 13, 9, 0.62)',
                  border:
                    ally.equippedScene || ally.pinnedToHeader
                      ? '1px solid rgba(240, 200, 64, 0.55)'
                      : '1px solid var(--cs-border)',
                  borderRadius: '2px',
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                  {artUrl && (
                    <img
                      className="cs-portrait-frame"
                      src={artUrl}
                      alt={ally.name}
                      style={{
                        width: '100%',
                        height: 'auto',
                        aspectRatio: isScene ? '16 / 10' : '1',
                        objectFit: 'contain',
                        objectPosition: isScene ? 'center' : 'center top',
                      }}
                    />
                  )}

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: '0.35rem',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ color: 'var(--cs-ink)', fontSize: textSize('0.98rem') }}>
                      {ally.name}
                    </strong>
                  </div>

                  {ally.description && (
                    <p
                      className="cs-muted"
                      style={{ margin: 0, fontSize: textSize('0.84rem'), lineHeight: 1.35 }}
                    >
                      {ally.description}
                    </p>
                  )}

                  {ally.meaningfulDate && (
                    <div className="cs-muted" style={{ fontSize: textSize('0.76rem') }}>
                      {dateLabel(ally.meaningfulDate)}
                    </div>
                  )}
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '0.32rem',
                    paddingTop: '0.38rem',
                    borderTop: '1px solid rgba(212, 169, 72, 0.14)',
                  }}
                >
                  {isScene ? (
                    <button
                      type="button"
                      className={`cs-btn ${ally.equippedScene ? 'cs-btn-active' : ''}`}
                      style={{ fontSize: textSize('0.76rem'), padding: '0.18rem 0.48rem' }}
                      onClick={() =>
                        equipHeaderScene(ally.equippedScene ? null : ally.id)
                      }
                    >
                      {ally.equippedScene ? 'Equipped' : 'Equip Scene'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`cs-btn ${ally.pinnedToHeader ? 'cs-btn-active' : ''}`}
                      style={{ fontSize: textSize('0.76rem'), padding: '0.18rem 0.48rem' }}
                      title="Pin to header"
                      onClick={() => togglePinAlly(ally.id)}
                    >
                      {ally.pinnedToHeader ? '★ Pinned' : '☆ Pin'}
                    </button>
                  )}

                  <button
                    type="button"
                    className="cs-btn"
                    style={{ fontSize: textSize('0.76rem'), padding: '0.18rem 0.48rem' }}
                    onClick={() => openEditModal(ally)}
                  >
                    Edit
                  </button>

                </div>
              </article>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div
          className="cs-backdrop is-center"
          role="dialog"
          aria-modal="true"
          aria-label={editingAlly ? 'Edit Ally' : 'Add Ally'}
          onClick={dismiss}
        >
          <form
            className="cs-modal cs-modal-wide cs-object-editor"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmit}
          >
            <ItemHead onClose={cancel} closeLabel="Cancel">{editingAlly ? 'Edit Ally' : 'Add Ally'}</ItemHead>
            {!editingAlly && (
              <ExamplePicks names={SHARED_EXAMPLES.allies} taken={sheet.allies.map((a) => a.name)} onPick={(example) => {
                upsertAlly({ name: example, kind: 'ally', artKey: PICTURE_FOR[example] ?? 'legacy-lantern', description: '', claimedAt: todayIso });
                setModalOpen(false);
              }} />
            )}
            <div className="cs-item-columns">
              <div className="cs-item-who">
                <ItemWords name={name} onName={(text) => { setName(text); setCloseError(''); }}
                  description={description} onDescription={setDescription} placeholder="What they mean to you" />
                {previewArt && <img src={previewArt} alt={formatArtLabel(displayedAllyKey(artKey))} className="cs-portrait-frame cs-item-picture" />}
              </div>
              <div className="cs-item-rest">
                <div className="cs-item-fields">
                  <label>
                    Special date
                    <input className="cs-input" type="date" value={meaningfulDate} onChange={(e) => setMeaningfulDate(e.target.value)} />
                  </label>
                </div>
                <EditorPopout label="Change picture" title="Artwork"
                  open={artOpen} onOpenChange={setArtOpen}>
                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(auto-fill, minmax(64px, 1fr))',
                      gap: '0.35rem',
                      maxHeight: '190px',
                      overflowY: 'auto',
                      padding: '0.35rem',
                      background: 'var(--cs-bg-deep)',
                      border: '1px solid var(--cs-border)',
                      borderRadius: '2px',
                    }}
                  >
                    {ALLY_PICKER_KEYS.map((key) => {
                      const thumb = getAllyArt(key);
                      const selected = displayedAllyKey(artKey) === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          title={formatArtLabel(key)}
                          aria-pressed={selected}
                          onClick={() => setArtKey(key)}
                          style={{
                            padding: 2,
                            border: selected
                              ? '2px solid var(--cs-quest-gold)'
                              : '1px solid var(--cs-border)',
                            background: selected
                              ? 'rgba(240, 200, 64, 0.18)'
                              : 'rgba(19, 13, 9, 0.8)',
                            borderRadius: '2px',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                          }}
                        >
                          {thumb && (
                            <img
                              src={thumb}
                              alt={formatArtLabel(key)}
                              style={{
                                width: '100%',
                                height: 52,
                                objectFit: 'contain',
                                display: 'block',
                              }}
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </EditorPopout>
              </div>
            </div>

            {closeError && (
              <p role="alert" style={{ margin: 0, color: 'var(--cs-quest-gold)' }}>
                {closeError}
              </p>
            )}
            <div className="cs-item-foot">
              {editingAlly ? (
                <button
                  type="button"
                  className="cs-btn cs-btn-danger"
                  onClick={() => { removeAlly(editingAlly.id); setModalOpen(false); }}
                >
                  Remove
                </button>
              ) : null}
              <button
                type="submit"
                className="cs-btn cs-btn-gold"
                disabled={!name.trim()}
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}
      {undoNotice}
    </div>
  );
}
