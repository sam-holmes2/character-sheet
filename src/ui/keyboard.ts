/**
 * Phone keyboards shrink the page (MainActivity does it on Android 15 and up). While someone types,
 * `is-typing` on <html> clears the fixed bars, and the field and its Save or Send button stay in view.
 */
const KEYBOARD_MIN = 120;
const NOT_TYPED = /^(button|checkbox|color|date|datetime-local|file|image|month|radio|range|reset|submit|time|week)$/;

export function takesTyping(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement) return !NOT_TYPED.test(el.type) && !el.readOnly;
  return el instanceof HTMLTextAreaElement || el.isContentEditable;
}

function keepInView(field: HTMLElement): void {
  const save = field.closest('form')?.querySelector<HTMLElement>('[type="submit"], button:not([type])');
  if (save) {
    const height = save.getBoundingClientRect().bottom - field.getBoundingClientRect().top;
    if (height > 0 && height < window.innerHeight - 16) save.scrollIntoView({ block: 'nearest' });
  }
  field.scrollIntoView({ block: 'nearest' });
}

export function watchKeyboard(): void {
  // Rotating changes both sizes, so remember the full height for each width.
  const full = new Map<number, number>();
  const update = () => {
    const { innerWidth: width, innerHeight: height } = window;
    full.set(width, Math.max(full.get(width) ?? 0, height));
    const field = document.activeElement;
    const typing = takesTyping(field) && full.get(width)! - height > KEYBOARD_MIN;
    document.documentElement.classList.toggle('is-typing', typing);
    if (typing) requestAnimationFrame(() => keepInView(field));
  };
  update();
  window.addEventListener('resize', update);
  document.addEventListener('focusin', update);
}
