import { useMemo, useState } from 'react';
import { useSheetStore } from '../../state/useSheetStore';
import { RETIRED_STOCK_TITLES } from '../../domain/catalogue';
import { useEscapeClose } from '../components/useEscapeClose';

// CS-452: every control and earned title reads at 16px with a 44px target (CS-450 trial). Inline, so it
// outranks the phone backdrop's 40px button rule without touching other modals.
const READ_CONTROL = { fontSize: '16px', minHeight: '44px', minWidth: '44px', padding: '0.3rem 0.75rem' } as const;

interface AchievementsModalProps {
  open: boolean;
  onClose: () => void;
}

export function AchievementsModal({ open, onClose }: AchievementsModalProps) {
  const { sheet, applyOperations } = useSheetStore();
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

  if (!open) return null;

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
            Titles &amp; Achievements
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
            padding: '0.65rem',
            background: 'var(--cs-bg-deep)',
            border: '1px solid var(--cs-border)',
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '0.88rem', color: 'var(--cs-brass)' }}>
              Active Title
            </strong>
            <select
              className="cs-select"
              aria-label="Select active title"
              style={{ ...READ_CONTROL, maxWidth: '100%' }}
              value={sheet.title}
              onChange={(e) => applyOperations([{ type: 'setTitle', title: e.target.value }])}
            >
              <option value="">None (hidden)</option>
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
                  <button
                    key={t.id}
                    type="button"
                    className={`cs-earned-title ${worn ? 'is-worn' : ''}`}
                    aria-pressed={worn}
                    style={{ minHeight: '44px' }}
                    onClick={() => applyOperations([{ type: 'wearTitle', titleId: worn ? null : t.id }])}
                  >
                    <strong style={{ fontSize: '16px' }}>{t.name}</strong>
                    <span style={{ fontSize: '16px' }}>{t.why}</span>
                  </button>
                );
              })}
            </div>
          )}
          {titles.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
              {titles.map((t) => {
                const active = sheet.title === t;
                return (
                  <button
                    key={t}
                    type="button"
                    className={`cs-btn ${active ? 'cs-btn-gold' : ''}`}
                    style={READ_CONTROL}
                    onClick={() => applyOperations([{ type: 'setTitle', title: t }])}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '0.9rem', color: 'var(--cs-brass)' }}>
              Earned Achievements ({sheet.achievements.length})
            </strong>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
              <button
                type="button"
                className={`cs-btn ${sortBy === 'importance' ? 'cs-btn-gold' : ''}`}
                style={READ_CONTROL}
                onClick={() => setSortBy('importance')}
              >
                By Importance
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

          {sortedAchievements.length === 0 ? (
            <p className="cs-muted" style={{ margin: '0.25rem 0' }}>
              No achievements logged yet.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
              {sortedAchievements.map((ach) => (
                <div
                  key={ach.id}
                  className="cs-achievement-row"
                  style={{
                    padding: '0.52rem 0.68rem',
                    background: 'rgba(19, 13, 9, 0.58)',
                    border: ach.featured
                      ? '1px solid rgba(240, 200, 64, 0.55)'
                      : '1px solid var(--cs-border)',
                    borderLeft: ach.featured ? '3px solid var(--cs-quest-gold)' : undefined,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, color: ach.featured ? 'var(--cs-quest-gold)' : 'var(--cs-ink)' }}>
                      {ach.featured ? '★ ' : ''}{ach.title}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                      <span className="cs-muted" style={{ fontSize: '0.76rem' }}>
                        {ach.date ?? ''}
                      </span>
                      <button
                        type="button"
                        className={`cs-btn ${ach.featured ? 'cs-btn-gold' : ''}`}
                        style={READ_CONTROL}
                        onClick={() =>
                          applyOperations([{ type: 'setFeaturedAchievement', achievementId: ach.id }])
                        }
                      >
                        {ach.featured ? 'Featured' : 'Feature under name'}
                      </button>
                    </div>
                  </div>
                  {ach.description && (
                    <div className="cs-muted" style={{ fontSize: '0.84rem', marginTop: '0.18rem' }}>
                      {ach.description}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
