/** Opens a tab of the phone's bar. True when that changed the screen; always false on the web, which has no bar. */
export function showPhoneTab(tab: 'sheet' | 'quests'): boolean {
  const button = document.querySelector<HTMLElement>(`.csm-bar [data-tab="${tab}"]`);
  if (!button || button.getAttribute('aria-current') === 'page') return false;
  button.click();
  return true;
}
