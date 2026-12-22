/** Keeps the latest message in view when a keyboard or a growing text box shrinks the chat, unless someone has scrolled up to read. */
export function stickToEnd(log: HTMLElement): () => void {
  let atEnd = true;
  const onScroll = () => {
    atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
  };
  const watch = new ResizeObserver(() => {
    if (atEnd) log.scrollTop = log.scrollHeight;
  });
  log.addEventListener('scroll', onScroll, { passive: true });
  watch.observe(log);
  return () => {
    watch.disconnect();
    log.removeEventListener('scroll', onScroll);
  };
}
