/** Keeps the latest message in view when a keyboard or a growing text box shrinks the chat, unless someone has scrolled up to read. */
export function stickToEnd(log: HTMLElement): () => void {
  let atEnd = true;
  let height = log.clientHeight;
  const onScroll = () => {
    // It has just changed size, so this scroll was for the old one. The watcher below decides.
    if (log.clientHeight !== height) return;
    atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  };
  const watch = new ResizeObserver(() => {
    height = log.clientHeight;
    if (atEnd) log.scrollTop = log.scrollHeight;
  });
  log.addEventListener('scroll', onScroll, { passive: true });
  watch.observe(log);
  return () => {
    watch.disconnect();
    log.removeEventListener('scroll', onScroll);
  };
}
