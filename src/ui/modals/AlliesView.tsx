import { useEffect, useMemo, useState } from 'react';
import { ALLY_ART, ALLY_PICKER_KEYS, getAllyArt } from '../../assets/allyArt';
import type { AllyEntry } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';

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
  const [artKey, setArtKey] = useState<string>(ALLY_PICKER_KEYS[0] ?? 'FoxRed');
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [meaningfulDate, setMeaningfulDate] = useState('');

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [modalOpen]);

  const pickerArtKeys = useMemo(() => {
    if (editingAlly && artKey && !ALLY_PICKER_KEYS.includes(artKey) && ALLY_ART[artKey]) {
      return [artKey, ...ALLY_PICKER_KEYS];
    }
    return ALLY_PICKER_KEYS;
  }, [editingAlly, artKey]);

  const openAddModal = () => {
    setEditingAlly(null);
    setArtKey(ALLY_PICKER_KEYS[0] ?? 'FoxRed');
    setName('');
    setDescription('');
    setMeaningfulDate('');
    setModalOpen(true);
  };

  const openEditModal = (ally: AllyEntry) => {
    setEditingAlly(ally);
    setArtKey(ally.artKey);
    setName(ally.name);
    setDescription(ally.description);
    setMeaningfulDate(ally.meaningfulDate ?? '');
    setModalOpen(true);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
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
    setModalOpen(false);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
      <div className="cs-fullscreen-toolbar">
        <span className="cs-muted" style={{ fontSize: '0.86rem' }}>
          {sheet.allies.length} {sheet.allies.length === 1 ? 'ally' : 'allies'}
        </span>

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
            No allies claimed yet. Click + Add Ally to add one.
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
            const artUrl =
              getAllyArt(ally.artKey, 'portrait') ??
              getAllyArt(ally.artKey, 'full') ??
              getAllyArt(ally.artKey, 'thumbnail');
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
                        height: isScene ? 140 : 168,
                        objectFit: 'cover',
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
                    <strong style={{ color: 'var(--cs-ink)', fontSize: '0.98rem' }}>
                      {ally.name}
                    </strong>
                  </div>

                  {ally.description && (
                    <p
                      className="cs-muted"
                      style={{ margin: 0, fontSize: '0.84rem', lineHeight: 1.35 }}
                    >
                      {ally.description}
                    </p>
                  )}

                  {ally.meaningfulDate && (
                    <div className="cs-muted" style={{ fontSize: '0.76rem' }}>
                      Date: {ally.meaningfulDate}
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
                      className={`cs-btn ${ally.equippedScene ? 'cs-btn-gold cs-btn-active' : ''}`}
                      style={{ fontSize: '0.76rem', padding: '0.18rem 0.48rem' }}
                      onClick={() =>
                        equipHeaderScene(ally.equippedScene ? null : ally.id)
                      }
                    >
                      {ally.equippedScene ? 'Equipped' : 'Equip Scene'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className={`cs-btn ${ally.pinnedToHeader ? 'cs-btn-gold cs-btn-active' : ''}`}
                      style={{ fontSize: '0.76rem', padding: '0.18rem 0.48rem' }}
                      title="Pin to header"
                      onClick={() => togglePinAlly(ally.id)}
                    >
                      {ally.pinnedToHeader ? '★ Pinned' : '☆ Pin'}
                    </button>
                  )}

                  <button
                    type="button"
                    className="cs-btn"
                    style={{ fontSize: '0.76rem', padding: '0.18rem 0.48rem' }}
                    onClick={() => openEditModal(ally)}
                  >
                    Edit
                  </button>

                  <button
                    type="button"
                    className="cs-btn cs-btn-danger"
                    style={{
                      fontSize: '0.76rem',
                      padding: '0.18rem 0.48rem',
                      marginLeft: 'auto',
                    }}
                    onClick={() => removeAlly(ally.id)}
                  >
                    Remove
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
          onClick={() => setModalOpen(false)}
        >
          <form
            className="cs-modal cs-modal-wide"
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSubmit}
          >
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.5rem',
              }}
            >
              <strong
                style={{
                  fontFamily: 'var(--cs-font-display)',
                  fontSize: '1.05rem',
                  letterSpacing: '0.06em',
                  textTransform: 'uppercase',
                  color: 'var(--cs-quest-gold)',
                }}
              >
                {editingAlly ? 'Edit Ally' : 'Add Ally'}
              </strong>
              <button
                type="button"
                className="cs-btn"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.5rem',
                }}
              >
                <span className="cs-muted" style={{ fontSize: '0.8rem' }}>
                  Artwork ({formatArtLabel(artKey)})
                </span>
              </div>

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
                {pickerArtKeys.map((key) => {
                  const thumb =
                    getAllyArt(key, 'thumbnail') ??
                    getAllyArt(key, 'portrait') ??
                    getAllyArt(key, 'full');
                  const selected = artKey === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      title={formatArtLabel(key)}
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
                            objectFit: 'cover',
                            display: 'block',
                          }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'minmax(0, 1fr) 170px',
                gap: '0.45rem',
              }}
            >
              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.18rem' }}>
                <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                  Name
                </span>
                <input
                  className="cs-input"
                  type="text"
                  required
                  placeholder="e.g. Ember Fox or Trusted Friend"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: '0.18rem' }}>
                <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                  Meaningful date (optional)
                </span>
                <input
                  className="cs-input"
                  type="date"
                  value={meaningfulDate}
                  onChange={(e) => setMeaningfulDate(e.target.value)}
                />
              </label>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: '0.18rem' }}>
              <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                Description
              </span>
              <textarea
                className="cs-textarea"
                rows={3}
                placeholder="What does this companion, person, or keepsake mean to you?"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.45rem' }}>
              <button
                type="button"
                className="cs-btn"
                onClick={() => setModalOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="cs-btn cs-btn-gold"
                disabled={!name.trim()}
              >
                Claim &amp; Save
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
