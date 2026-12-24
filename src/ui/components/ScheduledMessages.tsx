import { useEffect, useState } from 'react';
import { loadNativeNotifyPrefs, saveNativeNotifyPrefs } from '../../adapters/notify';
import { requestNativeNotifyPermission } from '../../adapters/nativeNotify';
import { loadOutreach, updateOutreach } from '../../adapters/outreach';
import { CHECKIN_NOTIFICATION_ID, DEFAULT_NATIVE_NOTIFY_PREFS, planNotifications, WINDDOWN_NOTIFICATION_ID, type NativeNotifyPrefs, type PlannedNotification } from '../../domain/notificationPlan';
import { HOW_OFTEN, NEW_OUTREACH, withPrefs, type Outreach, type OutreachPrefs } from '../../domain/outreach';
import { remindsFor, timesByDay } from '../../domain/questSchedule';
import { useSheetStore } from '../../state/useSheetStore';
import { useSensitiveHidden } from '../sensitiveMode';
import { GrowingTextarea } from './GrowingTextarea';
import './scheduledMessages.css';

const when = (ms: number) => new Date(ms).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const isFor = ({ route }: PlannedNotification, questId: string) => (route.kind === 'quest' && route.questId === questId) || (route.kind === 'quests' && route.questIds.includes(questId));

/** Everything the phone will show, in one place: messages from the sheet, quest reminders and check-ins. */
export function ScheduledMessages() {
  const { sheet, todayIso, applyOperations } = useSheetStore();
  const [hideSensitive] = useSensitiveHidden();
  const [prefs, setPrefs] = useState<NativeNotifyPrefs>(DEFAULT_NATIVE_NOTIFY_PREFS);
  const [outreach, setOutreach] = useState<Outreach>(NEW_OUTREACH);
  const [ready, setReady] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const [deleted, setDeleted] = useState<Outreach['planned'][number] | null>(null);

  useEffect(() => {
    let live = true;
    void Promise.all([loadNativeNotifyPrefs(), loadOutreach()]).then(([p, o]) => {
      if (!live) return;
      setPrefs(p);
      setOutreach(o);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!ready) return null;

  const setPref = (patch: Partial<NativeNotifyPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    return saveNativeNotifyPrefs(next, sheet);
  };
  const change = (fn: (now: Outreach) => Outreach) => void updateOutreach(sheet, fn).then((next) => { setOutreach(next); setUnsaved(false); }, () => setUnsaved(true));
  const setChat = (patch: Partial<OutreachPrefs>) => {
    if (patch.on) void requestNativeNotifyPermission();
    change((now) => withPrefs(now, { ...now.prefs, ...patch }, Date.now()));
  };
  const editQuest = (questId: string, patch: { dueTime?: string; dueTimeByWeekday?: undefined }) => applyOperations([{ type: 'updateQuest', questId, patch }], todayIso);

  const now = Date.now();
  const planned = planNotifications(sheet, { ...prefs, questsEnabled: true, checkInEnabled: true, windDownEnabled: true }, new Date(now));
  const timed = sheet.quests.filter((q) => !q.parentId && (q.dueTime || Object.keys(q.dueTimeByWeekday ?? {}).length) && !(hideSensitive && q.sensitive)
    && (!remindsFor(q) || planned.some((p) => isFor(p, q.id))));
  const chat = outreach.prefs;
  const coming = chat.on ? outreach.planned.filter((m) => m.atMs > now) : [];
  const tick = (label: string, checked: boolean, onChange: (on: boolean) => void) => (
    <label><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>
  );

  return (
    <section className="cs-scheduled" aria-label="Messages and reminders">
      <h3>What I pop up for</h3>
      {tick('Chats and replies', chat.on, (on) => setChat({ on }))}
      {tick('Quest reminders', prefs.questsEnabled, (questsEnabled) => setPref({ questsEnabled }))}
      <label>Check-in reminder
        <select value={prefs.checkInEnabled ? sheet.headerConfig.checkInCadenceHours ?? 4 : 'off'} onChange={async (e) => {
          const { value } = e.target;
          // Saved first: a change to the sheet sets the reminders again from what is saved.
          await setPref({ checkInEnabled: value !== 'off' });
          if (value !== 'off') applyOperations([{ type: 'updateHeaderConfig', patch: { checkInCadenceHours: Number(value) } }]);
        }}>
          <option value="off">Off</option>
          {[1, 2, 4, 6, 8].map((h) => <option key={h} value={h}>{h === 1 ? 'Every hour' : `Every ${h} hours`}</option>)}
        </select>
      </label>
      {chat.on ? (
        <>
          <label>How often I start a chat
            <select value={chat.everyDays} onChange={(e) => setChat({ everyDays: Number(e.target.value) })}>
              {HOW_OFTEN.map((h) => <option key={h.days} value={h.days}>{h.label}</option>)}
            </select>
          </label>
          <label>From <input type="time" value={chat.from} onChange={(e) => { if (e.target.value && e.target.value < chat.to) setChat({ from: e.target.value }); }} /></label>
          <label>Until <input type="time" value={chat.to} onChange={(e) => { if (e.target.value > chat.from) setChat({ to: e.target.value }); }} /></label>
          {tick('About my quests', chat.about.quests, (quests) => setChat({ about: { ...chat.about, quests } }))}
          {tick('About things I told you', chat.about.talks, (talks) => setChat({ about: { ...chat.about, talks } }))}
          {tick('A recap now and then of what you’ve learned about me', chat.about.recaps, (recaps) => setChat({ about: { ...chat.about, recaps } }))}
        </>
      ) : null}
      {tick('Show the words on a locked phone', prefs.showWhenLocked, (showWhenLocked) => setPref({ showWhenLocked }))}

      <h3>Coming up</h3>
      {unsaved ? <p role="alert">Your last change is not saved. Free up some space on this device, then change it again.</p> : null}
      {deleted ? (
        <p role="status">Deleted. <button type="button" className="cs-btn" onClick={() => { change((o) => ({ ...o, planned: [...o.planned.filter((x) => x.id !== deleted.id), deleted].sort((a, b) => a.atMs - b.atMs) })); setDeleted(null); }}>Undo</button></p>
      ) : null}
      {coming.map((m) => (
        <div key={m.id} className="cs-scheduled-row">
          <strong>{when(m.atMs)}</strong>
          <GrowingTextarea value={m.text} maxLength={240} aria-label={`Message for ${when(m.atMs)}`}
            onChange={(e) => setOutreach({ ...outreach, planned: outreach.planned.map((x) => (x.id === m.id ? { ...x, text: e.target.value, edited: true } : x)) })}
            onBlur={() => {
              if (m.edited && m.text.trim()) change((o) => ({ ...o, planned: o.planned.map((x) => (x.id === m.id ? { ...x, text: m.text.trim(), edited: true } : x)) }));
            }} />
          <button type="button" className="cs-btn" onClick={() => { setDeleted(m); change((o) => ({ ...o, planned: o.planned.filter((x) => x.id !== m.id) })); }}>Delete</button>
        </div>
      ))}
      {timed.map((q) => {
        const next = planned.find((p) => isFor(p, q.id));
        const on = remindsFor(q) && prefs.questsEnabled;
        return (
          <div key={q.id} className="cs-scheduled-row">
            <strong>{q.title}</strong>
            <span>{on && next ? `Next: ${when(next.atMs)}` : 'Paused'}</span>
            {Object.keys(q.dueTimeByWeekday ?? {}).length ? <span>{timesByDay(q)}</span> : <input type="time" aria-label={`Time for ${q.title}`} value={q.dueTime} onChange={(e) => { if (e.target.value) editQuest(q.id, { dueTime: e.target.value, dueTimeByWeekday: undefined }); }} />}
            <button type="button" className="cs-btn" onClick={() => applyOperations([{ type: 'toggleQuestReminder', questId: q.id, enabled: !remindsFor(q) }], todayIso)}>{remindsFor(q) ? 'Pause' : 'Resume'}</button>
            <button type="button" className="cs-btn" onClick={() => editQuest(q.id, { dueTime: undefined, dueTimeByWeekday: undefined })}>Delete reminder</button>
          </div>
        );
      })}
      {([['Check-in', CHECKIN_NOTIFICATION_ID, 'checkInEnabled'], ['Night wind-down', WINDDOWN_NOTIFICATION_ID, 'windDownEnabled']] as const).map(([label, id, key]) => {
        const next = planned.find((p) => p.id === id);
        return next || !prefs[key] ? (
          <div key={id} className="cs-scheduled-row">
            <strong>{label}</strong>
            <span>{prefs[key] && next ? `Next: ${when(next.atMs)}` : 'Paused'}</span>
            <button type="button" className="cs-btn" onClick={() => void setPref({ [key]: !prefs[key] })}>{prefs[key] ? 'Pause' : 'Resume'}</button>
          </div>
        ) : null;
      })}
      {tick('Workout rest timer alerts', prefs.restTimerEnabled, (restTimerEnabled) => setPref({ restTimerEnabled }))}
      <p>Quiet from {prefs.quietStart} to {prefs.quietEnd}, except for times you set yourself.</p>
    </section>
  );
}
