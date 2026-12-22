import { useEffect, useRef, useState } from 'react';

interface Props {
  privateVisible: boolean;
  id: string;
  questionVersion?: string;
  disabled: boolean;
  onJournal?: () => void;
}

const accepted = {
  requested: 'Chat requested. Your question stays open.',
  opening: 'A chat is already opening.',
  'review-changes': 'The question changed. Review it in the existing chat.',
  'check-first-reply': 'Check that the first reply arrived in the existing chat.',
};
const refused = {
  'use-journal': 'This question needs the Sheet Journal.',
  'refresh-question': 'Refresh the question before discussing it.',
  'check-existing': 'Check your existing chats before trying again.',
  'retry-open': 'The chat exists. Try opening it again.',
  'login-unavailable': 'Check your chat sign-in.',
  'routing-unavailable': 'The selected model is unavailable.',
  'launcher-unavailable': 'The chat app is unavailable.',
};
const unknown = 'Couldn’t confirm whether chat opened. Check your chats.';

export function CompassDiscuss({ privateVisible, id, questionVersion, ...rest }: Props) {
  if (!privateVisible || !/^c_[a-f0-9]{10}(-[0-9]{1,4})?$/.test(id) ||
      !questionVersion || !/^[a-f0-9]{64}$/.test(questionVersion)) return null;
  return <Discuss key={id + questionVersion} id={id} version={questionVersion} {...rest} />;
}

function Discuss({ id, version, disabled, onJournal }: Pick<Props, 'id' | 'disabled' | 'onJournal'> & { version: string }) {
  const pending = useRef<AbortController | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => () => pending.current?.abort(), []);

  async function open() {
    if (disabled || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/__compass-discuss', {
        method: 'POST', cache: 'no-store', mode: 'same-origin', redirect: 'error',
        referrerPolicy: 'no-referrer', signal: controller.signal,
        headers: { 'Content-Type': 'application/json', 'x-cs-discuss': 'private-visible',
          'x-cs-id': id, 'x-cs-question-version': version },
      });
      const { status } = await response.json();
      const messages: Record<string, string> = response.status === 202 ? accepted :
        response.status === 409 ? refused : {};
      setMessage(typeof status === 'string' && Object.hasOwn(messages, status) ? messages[status] : unknown);
    } catch {
      setMessage(unknown);
    } finally {
      pending.current = null;
      setBusy(false);
    }
  }

  return <>
    <button type="button" className="cs-card-discuss" disabled={disabled || busy}
      onClick={() => void open()}>{busy ? 'Opening…' : 'Discuss in chat'}</button>
    {onJournal && <button type="button" disabled={disabled || busy} onClick={onJournal}>Open Journal</button>}
    {message && <span role="status">{message}</span>}
  </>;
}
