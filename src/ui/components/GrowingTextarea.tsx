import { useLayoutEffect, useRef, type TextareaHTMLAttributes } from 'react';

interface GrowingTextareaProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> {
  value: string;
  /** Enter (without Shift or IME composition) submits; Shift+Enter inserts a newline. */
  onSubmitKey?: () => void;
}

/** A text box as tall as its text: no inner scrollbar, no length cap, the whole answer stays visible. */
export function GrowingTextarea({ value, onSubmitKey, onKeyDown, ...rest }: GrowingTextareaProps) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => {
      // Measuring collapses the box for a moment; put the page back so it never jumps mid-sentence.
      const top = window.scrollY;
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
      if (window.scrollY !== top) window.scrollTo({ top, behavior: 'instant' });
    };
    fit();
    // Rewrapping at a new width changes the height the text needs.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [value]);

  return (
    <textarea
      {...rest}
      ref={ref}
      rows={1}
      value={value}
      onKeyDown={(e) => {
        onKeyDown?.(e);
        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && onSubmitKey) {
          e.preventDefault();
          onSubmitKey();
        }
      }}
    />
  );
}
