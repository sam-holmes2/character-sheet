import { describe, expect, it } from 'vitest';
import { sanitizeReplays } from './pendingOps';
import { applySheetOperations } from './actions';
import { createStarterSheet } from './seedSheet';
import { sanitizeQuestLinks } from './types';

describe('CS-110 quest links', () => {
  it('keeps https links and drops everything else', () => {
    const links = sanitizeQuestLinks([
      { url: 'https://example.com/deliveries', label: 'Deliveries' },
      { url: 'http://example.com', label: 'plain http' },
      { url: 'http://127.0.0.1:2223/budget.html', label: 'Local dashboard' },
      { url: 'javascript:alert(1)', label: 'script' },
      { url: 'https://user:pw@example.com', label: 'creds' },
      { url: 'https://example.com', label: '' },
      { url: 'https://example.com', label: 'x'.repeat(61) },
      { url: 'not a url', label: 'junk' },
      { url: 'https://not%20a%20link', label: 'what Chrome makes of words' },
      { url: 'https://dentist', label: 'one word' },
    ]);
    expect(links).toEqual([
      { url: 'https://example.com/deliveries', label: 'Deliveries' },
      { url: 'http://127.0.0.1:2223/budget.html', label: 'Local dashboard' },
    ]);
    expect(sanitizeQuestLinks('https://example.com')).toBeUndefined();
    expect(sanitizeQuestLinks([])).toBeUndefined();
  });

  it('caps at five links', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ url: `https://example.com/${i}`, label: `L${i}` }));
    expect(sanitizeQuestLinks(many)).toHaveLength(5);
  });

  it('travels through importQuests and updateQuest replays', () => {
    const [batch] = sanitizeReplays([{
      id: 'rp_2026-12-20-links', label: 'links', ops: [
        { type: 'importQuests', batch: 'sample-import', quests: [{
          id: 'q_tr_test', kind: 'side', title: 'Check subscription renewal', nextStep: 'Open the account page',
          doneWhen: 'Kept or cancelled', links: [{ url: 'https://example.com/account', label: 'Account' }],
        }] },
        { type: 'updateQuest', questId: 'q_tr_test', patch: { links: [{ url: 'https://example.com/a', label: 'A' }, { url: 'ftp://x', label: 'bad' }], dueDate: '2027-02-01' } },
      ],
    }]);
    expect(batch.ops).toHaveLength(2);
    const sheet = applySheetOperations(createStarterSheet('2026-12-20'), batch.ops, '2026-12-20').sheet;
    const q = sheet.quests.find((x) => x.id === 'q_tr_test')!;
    expect(q.nextStep).toBe('Open the account page');
    expect(q.doneWhen).toBe('Kept or cancelled');
    expect(q.links).toEqual([{ url: 'https://example.com/a', label: 'A' }]);
    expect(q.dueDate).toBe('2027-02-01');
  });
});
