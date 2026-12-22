import { createPortal } from 'react-dom';
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

interface TooltipProps {
  content: ReactNode;
  children: ReactNode;
  className?: string;
}

interface TipCoords {
  left: number;
  top: number;
  placeBelow: boolean;
}

export function Tooltip({ content, children, className }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<TipCoords>({ left: 0, top: 0, placeBelow: false });
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const tipId = useId();

  const updatePos = useCallback(() => {
    const trigger = wrapRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const bubbleWidth = bubbleRef.current?.offsetWidth ?? 240;
    const bubbleHeight = bubbleRef.current?.offsetHeight ?? 68;
    const margin = 10;

    const placeBelow = rect.top < bubbleHeight + 18;
    const rawCenter = rect.left + rect.width / 2;
    const minCenter = margin + bubbleWidth / 2;
    const maxCenter = Math.max(minCenter, window.innerWidth - margin - bubbleWidth / 2);
    const clampedLeft = Math.max(minCenter, Math.min(maxCenter, rawCenter));
    const top = placeBelow ? rect.bottom + 8 : rect.top - 8;

    setCoords({ left: clampedLeft, top, placeBelow });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePos();
    const onScrollOrResize = () => updatePos();
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, updatePos]);

  if (!content) {
    return <>{children}</>;
  }

  // The illustrated header clips its scenery. Render its fixed tips outside that clip.
  const bubble = open && (
    <div
      ref={bubbleRef}
      id={tipId}
      role="tooltip"
      className={`cs-tooltip ${coords.placeBelow ? 'is-below' : 'is-above'}`}
      style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
    >
      {content}
    </div>
  );

  return (
    <span
      ref={wrapRef}
      className={className ? `cs-tip-wrap ${className}` : 'cs-tip-wrap'}
      aria-describedby={open ? tipId : undefined}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {children}
      {bubble && (wrapRef.current?.closest('.cs-hud-header, .csm-header')
        ? createPortal(bubble, document.body)
        : bubble)}
    </span>
  );
}
