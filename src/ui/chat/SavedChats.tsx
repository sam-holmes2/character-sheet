import { useEffect, useRef, useState } from 'react';
import { deleteChat, listChats, saveChat, savePastedChat, type LoggedChat, type LoggedMessage } from '../../adapters/chatLog';
import { describeOffer, offerIsOnSheet } from '../../domain/chatChanges';
import type { SheetV2 } from '../../domain/types';
import { useSheetStore } from '../../state/useSheetStore';
import { GrowingTextarea } from '../components/GrowingTextarea';
import './savedChats.css';

interface LiveChat {
  id: string;
  messages: { id: string; role: 'user' | 'ai'; text: string; backendLabel?: string }[];
}

/** Saves each message as it appears; false once a save fails, so the chat can say so. */
export function useSavedChats(chats: readonly LiveChat[], enabled: boolean): boolean {
  const done = useRef(new Set<string>());
  const [ok, setOk] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    for (const chat of chats) {
      const fresh = chat.messages.filter((m) => !done.current.has(`${chat.id}/${m.id}`));
      if (fresh.length === 0) continue;
      const at = new Date().toISOString();
      const keys = fresh.map((m) => `${chat.id}/${m.id}`);
      keys.forEach((k) => done.current.add(k));
      saveChat({
        id: chat.id,
        source: 'app',
        startedAt: at,
        messages: fresh.map((m) => ({
          id: m.id,
          from: m.role === 'ai' ? 'ai' : 'me',
          text: m.text,
          at,
          ...(m.backendLabel ? { via: m.backendLabel } : {}),
        })),
      }).then(
        () => setOk(true),
        () => {
          keys.forEach((k) => done.current.delete(k)); // tried again with the next message
          setOk(false);
        },
      );
    }
  }, [chats, enabled]);
  return ok;
}

/** What the app knows about a reply, so an old "Added!" is never the only word on it. */
const appTold = (m: LoggedMessage, sheet: SheetV2): string[] => [
  ...(m.app ?? []),
  ...(m.offered ?? []).flatMap((op) => {
    const line = describeOffer(op, m.offered!, sheet);
    return line ? [`${line} (${offerIsOnSheet(op, sheet) ? 'done' : 'not on your sheet now'})`] : [];
  }),
];

const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

/** The player's own past chats: read, delete, or bring one in from another AI app. */
export function SavedChats({ saving, onDeleted }: { saving: boolean; onDeleted?: (id: string) => void }) {
  const { sheet } = useSheetStore();
  const [open, setOpen] = useState(false);
  const [chats, setChats] = useState<LoggedChat[]>([]);
  const [readingId, setReadingId] = useState<string | null>(null);
  const reading = chats.find((c) => c.id === readingId);
  const [pasted, setPasted] = useState('');
  const [problem, setProblem] = useState('');

  const refresh = () => listChats().then(setChats);
  const act = (work: Promise<unknown>) => {
    setProblem('');
    void work.then(refresh).catch(() => setProblem('That did not work. Your saved chats have not changed. Try again.'));
  };

  return (
    <div className="cs-saved-chats">
      <button
        type="button"
        className="cs-btn"
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
          if (!open) act(Promise.resolve());
        }}
      >
        Past chats
      </button>
      {saving ? null : <p role="alert">This chat is not being saved. Copy anything you want to keep, then free up some space on this device.</p>}
      {open ? (
        <section aria-label="Past chats">
          <p>Kept word for word on this device, even after Clear. Not in Google Drive yet.</p>
          {reading ? (
            <>
              <button type="button" className="cs-btn" onClick={() => setReadingId(null)}>
                All past chats
              </button>
              {reading.messages.map((m) => (
                <p key={m.id} className="cs-saved-chat-line">
                  <strong>{reading.source === 'pasted' ? 'Pasted' : m.from === 'me' ? 'You' : (m.via ?? 'AI')}</strong>{' '}
                  <time dateTime={m.at}>{when(m.at)}</time>
                  <br />
                  {m.text}
                  {appTold(m, sheet).map((line) => <span key={line} className="cs-saved-chat-app">{line}</span>)}
                </p>
              ))}
              <button
                type="button"
                className="cs-btn"
                onClick={() => {
                  if (window.confirm('Delete this chat for good? This cannot be undone.')) act(deleteChat(reading.id).then(() => onDeleted?.(reading.id)));
                }}
              >
                Delete this chat
              </button>
            </>
          ) : (
            <>
              {chats.length === 0 ? <p>Nothing saved yet.</p> : null}
              {chats.map((c) => (
                <button key={c.id} type="button" className="cs-btn cs-saved-chat" onClick={() => setReadingId(c.id)}>
                  {when(c.startedAt)} · {c.source === 'pasted' ? 'From another app' : (c.messages[0]?.text ?? '').slice(0, 40)}
                </button>
              ))}
          <label>
            Add a chat from another AI app
            <GrowingTextarea value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="Paste the whole conversation" />
          </label>
          <button
            type="button"
            className="cs-btn cs-btn-gold"
            disabled={!pasted.trim()}
            onClick={() => act(savePastedChat(pasted).then(() => setPasted('')))}
          >
            Keep this chat
          </button>
            </>
          )}
          {problem ? <p role="alert">{problem}</p> : null}
        </section>
      ) : null}
    </div>
  );
}
