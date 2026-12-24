import { isNativeApp } from '../platform';
import { newMark, type FeedbackMark } from '../domain/feedbackAsk';

/** Kept on this device only: the name is not one a backup carries (see readPrefs). */
const KEY = 'feedback-mark';
export const FEEDBACK_MARK_EVENT = 'cs:feedback-mark';

export const OPEN_FEEDBACK_EVENT = 'cs:open-feedback';
/** Everything a person can choose to send, and nothing else. `picture` is a data URL from cleanPicture. */
export interface FeedbackNote { words: string; contact: string; picture?: string }

/**
 * The maker's private feedback page (scripts/feedback-inbox/worker.ts). Empty until it is live. Then also add its
 * address to connect-src in public/_headers, and say so in docs/privacy.md.
 */
const FEEDBACK_INBOX: string = (import.meta.env.DEV && import.meta.env.VITE_TEST_FEEDBACK_INBOX) || ''; // a build ignores the test address

/** The page can take no more for now, so trying again at once will not help. */
export class InboxFull extends Error {}

/** Sends a note the person has just looked over, and nothing else. Null while there is nowhere private to send it. */
export const senderFor = (inbox: string): ((note: FeedbackNote) => Promise<void>) | null => (inbox.startsWith('https://') ? async ({ words, contact, picture }) => {
  const res = await fetch(`${inbox}/note`, {
    method: 'POST', credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(30_000),
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ words, contact, ...(picture ? { picture } : {}) }),
  });
  if (res.status === 429 || res.status === 507) throw new InboxFull();
  if (!res.ok) throw new Error(`Not sent (${res.status})`);
} : null);
export const sendFeedback = senderFor(FEEDBACK_INBOX);

/**
 * The maker's Ko-fi page. While it is empty, nothing about donations shows (CS-549). Put https://ko-fi.com/samholmes2
 * here only once the maker is happy with the name and email its receipts show (card c_e0883ab162).
 */
const DONATE_PAGE: string = '';
/** Not in the phone app until Google Play's donation rules are settled, as one build serves both. */
export const donatePage = (page = DONATE_PAGE, native = isNativeApp()): string | null => (page.startsWith('https://ko-fi.com/') && !native ? page : null);

/** The public page offered while there is nowhere private to send a note. */
export const FEEDBACK_PAGE = 'https://github.com/sam-holmes2/character-sheet/issues/new';
export const whatsNewPage = (version: string) => `https://github.com/sam-holmes2/character-sheet/releases/tag/v${version}`;

export function readFeedbackMark(): FeedbackMark {
  try {
    const mark = JSON.parse(localStorage.getItem(KEY) ?? 'null') as FeedbackMark | null;
    return mark && Array.isArray(mark.days) && Number.isFinite(mark.asks) ? mark : newMark();
  } catch {
    return newMark();
  }
}

/** False when this browser cannot remember it, so nothing is asked that could not be dismissed. */
export function changeFeedbackMark(change: (mark: FeedbackMark) => FeedbackMark): boolean {
  try {
    const was = readFeedbackMark();
    const next = JSON.stringify(change(was));
    if (next === JSON.stringify(was)) return true;
    localStorage.setItem(KEY, next);
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(FEEDBACK_MARK_EVENT));
  return true;
}
