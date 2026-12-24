import { useState } from 'react';
import { makeId } from '../../domain/actions';
import { SHARED_EXAMPLES } from '../../domain/sharedExamples';
import type { ActivityMenuItem, ActivityMenuWindow } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { ExamplePicks } from '../components/ExamplePicks';
import { ItemDialog, ItemHead, ItemWords } from '../components/ItemPage';
import { dropDraft, useKeptDraft } from '../useKeptDraft';
import './activityIdeas.css';

/** The player's own list, offered at any hour. One fixed id, so two devices add to the same list. */
const OWN_LIST: ActivityMenuWindow = { id: 'own-ideas', title: 'Your ideas', startTime: '00:00', endTime: '00:00', enabled: true, autoPopup: false, activities: [] };

type Idea = { menu: ActivityMenuWindow; item?: ActivityMenuItem };

/** What to do now, in the player's own list: tap one to start it, or add, change and remove them by hand. */
export function ActivityIdeas({ menus, onStart }: { menus: ActivityMenuWindow[]; onStart: (menuId: string, title: string) => void }) {
  const { sheet, applyOperations } = useSheetStore();
  const [changing, setChanging] = useState(false);
  const [selected, setSelected] = useState<Idea | null>(null);
  const own = sheet.activityMenus.find((m) => m.id === OWN_LIST.id) ?? OWN_LIST;
  const now = menus.flatMap((menu) => menu.activities.map((item) => ({ menu, item })));
  const all = sheet.activityMenus.flatMap((menu) => menu.activities.map((item) => ({ menu, item })));
  const addNamed = (title: string) =>
    applyOperations([{ type: 'upsertActivityMenu', menu: { ...own, activities: [...own.activities, { id: makeId('activity'), title }] } }]);
  const examples = <ExamplePicks names={SHARED_EXAMPLES.activities} taken={all.map((i) => i.item.title)} onPick={addNamed} />;
  const addOwn = <button type="button" className="cs-btn cs-btn-gold" onClick={() => setSelected({ menu: own })}>Add your own</button>;

  return (
    <div className="cs-ideas">
      {now.length ? (
        <section aria-label="Recommended now">
          <h2 className="cs-activity-title">Recommended now</h2>
          <div className="cs-activity-ideas">
            {now.map(({ menu, item }) => (
              <button key={`${menu.id}:${item.id}`} type="button" className="cs-am-rec-btn" onClick={() => onStart(menu.id, item.title)}>
                {item.title}
                {item.durationMins ? <span className="cs-am-rec-mins">{item.durationMins}m</span> : null}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {all.length ? (
        <div className="cs-item-more">
          {addOwn}
          <button type="button" className="cs-btn" onClick={() => setChanging(true)}>Change ideas</button>
        </div>
      ) : (
        <section aria-label="What do you like doing?">
          <h2 className="cs-activity-title">What do you like doing?</h2>
          <p>Tap a few you enjoy. They will be here when you want an idea.</p>
          {examples}
          <div className="cs-item-more">{addOwn}</div>
        </section>
      )}

      {changing ? (
        <ItemDialog label="Your activity ideas" onClose={() => setChanging(false)}>
          <ItemHead onClose={() => setChanging(false)}>Your activity ideas</ItemHead>
          {all.length ? (
            <ul className="cs-idea-list">
              {all.map(({ menu, item }) => (
                <li key={`${menu.id}:${item.id}`}>
                  <button type="button" className="cs-btn" aria-label={`Change ${item.title}`} onClick={() => setSelected({ menu, item })}>
                    <strong>{item.title}</strong>
                    {item.note ? <span>{item.note}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {addOwn}
          {examples}
        </ItemDialog>
      ) : null}
      {selected ? <IdeaPage key={selected.item?.id ?? 'new'} {...selected} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function IdeaPage({ menu, item, onClose }: Idea & { onClose: () => void }) {
  const { applyOperations } = useSheetStore();
  const draftKey = `idea:${item?.id ?? 'new'}`;
  const saved = { title: item?.title ?? '', note: item?.note ?? '', mins: item?.durationMins ? String(item.durationMins) : '' };
  const [draft, setDraft] = useKeptDraft(draftKey, saved);
  const title = draft.title.trim();
  const changed = JSON.stringify(draft) !== JSON.stringify(saved);
  const put = (activities: ActivityMenuItem[]) => applyOperations([{ type: 'upsertActivityMenu', menu: { ...menu, activities } }]);

  const save = () => {
    if (!title) return;
    dropDraft(draftKey);
    if (!item || changed) {
      const mins = Math.round(Number(draft.mins));
      const next: ActivityMenuItem = { id: item?.id ?? makeId('activity'), title, note: draft.note.trim() || undefined, durationMins: mins > 0 ? mins : undefined };
      put(item ? menu.activities.map((a) => (a.id === item.id ? next : a)) : [...menu.activities, next]);
    }
    onClose();
  };
  /** Closing a changed one saves it; a new one keeps its words for next time. */
  const close = () => {
    if (item && changed && title) return save();
    if (!changed) dropDraft(draftKey);
    onClose();
  };

  return (
    <ItemDialog label="activity details" onClose={close}>
      <ItemHead onClose={close}>Activity idea</ItemHead>
      <ItemWords name={draft.title} onName={(text) => setDraft({ title: text })} autoFocus={!item}
        description={draft.note} onDescription={(text) => setDraft({ note: text })} placeholder="Anything to remember about it" />
      <div className="cs-item-fields">
        <label>
          Minutes (optional)
          <input className="cs-input" type="number" inputMode="numeric" min={1} max={720} value={draft.mins} onChange={(e) => setDraft({ mins: e.target.value })} />
        </label>
      </div>
      <div className="cs-item-more">
        <button type="button" className="cs-btn cs-btn-gold" disabled={!title} onClick={save}>{item ? 'Save' : 'Add'}</button>
        {item ? (
          <button type="button" className="cs-btn cs-btn-danger" onClick={() => {
            dropDraft(draftKey);
            put(menu.activities.filter((a) => a.id !== item.id));
            onClose();
          }}>
            Remove
          </button>
        ) : null}
      </div>
    </ItemDialog>
  );
}
