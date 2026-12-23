import { useEffect, useRef, useState } from 'react';
import type { CardImage } from '../../domain/cardBridge';
import './cardImageViewer.css';

interface Props {
  images: readonly CardImage[];
  src: string;
  onPick: (src: string) => void;
  onClose: () => void;
}

/** CS-519: fills the reader with one picture. The question's own answer and feedback fields stay beside it. */
export function CardImageViewer({ images, src, onPick, onClose }: Props) {
  const [actual, setActual] = useState(false);
  const [typing, setTyping] = useState(false);
  const back = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const image = images.find((i) => i.src === src) ?? images[0];

  useEffect(() => {
    back.current?.focus({ preventScroll: true });
    // Escape leaves the picture first. The reader's own Escape and the dialog's cancel must not also run.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      close.current();
    };
    // Stay small after typing starts. Growing back on blur would move the button being tapped.
    const onFocus = (e: FocusEvent) => { if (e.target instanceof HTMLTextAreaElement) setTyping(true); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('focusin', onFocus);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('focusin', onFocus);
    };
  }, []);

  return (
    <div className={`cs-card-viewer ${typing ? 'is-typing' : ''}`} role="group" aria-label="Full screen image"
      onClick={() => setTyping(false)}>
      <div className="cs-card-viewer-bar">
        <button type="button" ref={back} onClick={onClose}>‹ Back to question</button>
        {images.length > 1 && images.map((i, n) => (
          <button key={i.src} type="button" aria-pressed={i === image} onClick={() => onPick(i.src)}>
            {i.label ?? `Image ${n + 1}`}
          </button>
        ))}
        <button type="button" aria-pressed={actual} onClick={() => setActual(!actual)}>Zoom in</button>
      </div>
      <div key={image.src} className={`cs-card-viewer-stage ${actual ? 'is-actual' : ''}`} tabIndex={0} role="region" aria-label="Image, scroll to pan when zoomed">
        <img src={image.src} alt={image.label ?? 'Comparison option'} />
      </div>
      {image.caption && <p>{image.caption}</p>}
    </div>
  );
}
