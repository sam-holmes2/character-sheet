import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

interface Option {
  id: string;
  name: string;
  detail?: string;
  art?: string;
}

interface Props {
  gear?: boolean;
  title: string;
  current?: string;
  options: Option[];
  anchor: HTMLElement;
  onSelect: (id: string) => void;
  onClose: () => void;
  more?: { label: string; open: () => void };
}

export function HeaderPicker({ gear, title, current, options, anchor, onSelect, onClose, more }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    const place = () => {
      const box = anchor.getBoundingClientRect();
      const left = box.left + (box.width - el.offsetWidth) / 2;
      el.style.left = Math.max(8, Math.min(left, window.innerWidth - el.offsetWidth - 8)) + 'px';
      el.style.top = Math.max(8, Math.min(box.bottom + 8, window.innerHeight - el.offsetHeight - 8)) + 'px';
    };
    place();
    el.querySelector<HTMLButtonElement>('.is-current')?.focus();
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      el.close();
      anchor.focus({ preventScroll: true });
    };
  }, [anchor]);
  return createPortal(
    <dialog ref={ref} className={gear ? 'cs-avatar-picker cs-gear-picker' : 'cs-avatar-picker'} aria-label={title} onCancel={onClose}
      onClick={e => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose();
      }}>
      <div className="cs-avatar-picker-head">{title}
        <button type="button" className="cs-btn" aria-label="Close picker" onClick={onClose}>×</button>
      </div>
      <div className="cs-avatar-grid">
        {options.map(o => (
          <button key={o.id} type="button" aria-pressed={o.id === current}
            className={'cs-avatar-option' + (o.id === current ? ' is-current' : '')}
            onClick={() => { if (o.id !== current) onSelect(o.id); onClose(); }}>
            {o.art && <img src={o.art} alt="" />}
            <span>{o.name}</span>
            {o.detail && <small>{o.detail}</small>}
          </button>
        ))}
      </div>
      {more && <button type="button" className="cs-btn" onClick={() => { onClose(); more.open(); }}>{more.label}</button>}
    </dialog>, document.body,
  );
}
