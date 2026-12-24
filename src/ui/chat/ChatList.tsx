import { useEffect, useState } from 'react';
import { listChats, type LoggedChat } from '../../adapters/chatLog';
import { findInChats, keepsQuiet, openChats, titleOf } from '../../domain/findInChats';
import './savedChats.css';

const day = (iso: string) => {
  const at = new Date(iso);
  const today = new Date().toDateString() === at.toDateString();
  return today ? at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : at.toLocaleDateString([], { day: 'numeric', month: 'short', ...(at.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) });
};

/** Every chat they can carry on, with search. What the sheet knows about them is shared by all of them. */
export function ChatList({ current, unread, onOpen, onNew }: {
  current: string;
  /** Chats a reply arrived in while they were in another. */
  unread: ReadonlySet<string>;
  onOpen: (chatId: string, messageId?: string) => void;
  onNew: () => void;
}) {
  const [chats, setChats] = useState<LoggedChat[] | null>(null);
  const [problem, setProblem] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    let live = true;
    listChats().then((rows) => live && setChats(rows), () => live && setProblem(true));
    return () => { live = false; };
  }, [unread]);

  const found = chats && query.trim() ? findInChats(chats, query) : null;
  const titles = new Map((chats ?? []).map((c) => [c.id, titleOf(c)]));
  return (
    <div className="cs-sheet-chat-page cs-chat-list">
      <button type="button" className="cs-btn cs-btn-gold" onClick={onNew}>New chat</button>
      <label>
        Search your chats
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
      </label>
      {problem ? <p role="alert">I could not open your chats. They are still saved. Close this and try again.</p> : null}
      {found ? (
        <section aria-label="Search results">
          <p role="status">{found.length ? `${found.length === 50 ? 'Latest 50' : found.length} found` : 'Nothing found. Try fewer words.'}</p>
          {found.map((f) => (
            <button key={f.messageId} type="button" className="cs-btn cs-saved-chat" onClick={() => onOpen(f.chatId, f.messageId)}>
              <strong>{titles.get(f.chatId)}</strong> <time dateTime={f.at}>{day(f.at)}</time>
              <br />{f.from === 'me' ? 'You' : 'Sheet'}: {f.text}
            </button>
          ))}
        </section>
      ) : chats ? (
        <section aria-label="Your chats">
          {openChats(chats).map((c) => {
            const last = c.messages[c.messages.length - 1];
            return (
              <button key={c.id} type="button" className="cs-btn cs-saved-chat" aria-current={c.id === current ? 'true' : undefined} onClick={() => onOpen(c.id)}>
                <strong>{titleOf(c)}</strong> <time dateTime={last.at}>{day(last.at)}</time>
                <span className="cs-chat-last">{unread.has(c.id) ? 'New reply: ' : ''}{keepsQuiet(c) ? '' : last.text}</span>
              </button>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
