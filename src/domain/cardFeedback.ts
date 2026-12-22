export type Rating = 'up' | 'down';
export interface FeedbackDraft {
  questionVersion?: string;
  text: string;
  rating?: Rating;
}
interface Answer {
  option: string;
  note?: string;
}

const key = (id: string) => 'cs-card-feedback:' + id;

export function feedbackDraft(id: string, storage: Storage = sessionStorage): FeedbackDraft {
  const raw = storage.getItem(key(id));
  if (raw) {
    const { text, rating, questionVersion } = JSON.parse(raw);
    if (typeof text === 'string' && (rating === undefined || rating === 'up' || rating === 'down')) {
      return { text, rating, questionVersion };
    }
    throw new Error('Cannot read feedback draft');
  }
  return { text: '' };
}

export function writeFeedback(id: string, draft: FeedbackDraft, storage: Storage = sessionStorage) {
  if (draft.text || draft.rating) storage.setItem(key(id), JSON.stringify(draft));
  else storage.removeItem(key(id));
}

export class QuestionConflict extends Error {}

// Call only for explicit feedback or an explicit answer with feedback.
// Keep the exact request in this tab until confirmed, even across a reload.
export async function sendFeedback(id: string, answer?: Answer, storage: Storage = sessionStorage, questionVersion?: string) {
  const { text, rating, questionVersion: original } = feedbackDraft(id, storage);
  if (original !== questionVersion) throw new QuestionConflict();
  if (!rating && !text.trim()) throw new Error('Empty feedback');
  const request = { action: 'feedback', id, text, rating, answer, questionVersion };
  const pending = key(id) + ':pending';
  const content = JSON.stringify(request);
  const previous = JSON.parse(storage.getItem(pending) ?? 'null');
  const submissionId = previous?.content === content ? previous.submissionId : crypto.randomUUID();
  const attempt = JSON.stringify({ content, submissionId });
  storage.setItem(pending, attempt);
  const response = await fetch('/__cards', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...request, submissionId }),
  });
  if (response.status === 409) throw new QuestionConflict();
  if (!response.ok || (await response.json())?.ok !== true) throw new Error('Feedback did not save');
  if (storage.getItem(pending) === attempt) {
    storage.removeItem(pending);
    const current = feedbackDraft(id, storage);
    if (current.questionVersion === original && current.text === text && current.rating === rating) storage.removeItem(key(id));
  }
}
