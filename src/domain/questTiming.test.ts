import { describe, expect, it } from 'vitest';
import { inferQuestTiming, questSignalMode } from './questTiming';

const day = '2026-12-22';
const at = (hhmm: string) => new Date(`${day}T${hhmm}:00`);
const iso = (hhmm: string) => at(hhmm).toISOString();
const windDown = { title: 'Wind down for bed', dueTime: '22:30' };

describe('CS-53 inferred Quest timing', () => {
  it('ticking a 22:30 wind-down at 22:35 after Rest began at 22:28 records on time', () => {
    const modeLog = [{ mode: 'Rest' as const, startedAt: iso('22:28'), source: 'manual' as const }];
    expect(inferQuestTiming(windDown, day, at('22:35'), { modeLog })).toBe('on_time');
  });

  it('the same tick with no signal records late', () => {
    expect(inferQuestTiming(windDown, day, at('22:35'), {})).toBe('late');
  });

  it('a signal up to ten minutes after the due time still counts; later ones do not', () => {
    const rest = (hhmm: string) => ({ modeLog: [{ mode: 'Rest' as const, startedAt: iso(hhmm), source: 'auto' as const }] });
    expect(inferQuestTiming(windDown, day, at('23:00'), rest('22:40'))).toBe('on_time');
    expect(inferQuestTiming(windDown, day, at('23:00'), rest('22:41'))).toBe('late');
    expect(inferQuestTiming(windDown, day, at('23:00'), rest('20:30'))).toBe('late');
  });

  it('input idle and a Rest timer count for a wind-down; a different mode does not', () => {
    const idle = [{ mode: 'Create' as const, startedAt: iso('22:31'), source: 'auto' as const, gap: true as const }];
    expect(inferQuestTiming(windDown, day, at('22:50'), { modeLog: idle })).toBe('on_time');
    const restLog = [{ kind: 'rest' as const, startedAt: iso('22:20') }];
    expect(inferQuestTiming(windDown, day, at('22:50'), { restLog })).toBe('on_time');
    const work = [{ mode: 'Work' as const, startedAt: iso('22:25'), source: 'auto' as const }];
    expect(inferQuestTiming(windDown, day, at('22:50'), { modeLog: work })).toBe('late');
  });

  it('a Move quest uses the Move mode, and a same-named calendar event counts for any quest', () => {
    const walk = { title: 'Walk', dueTime: '13:00' };
    expect(questSignalMode('Walk')).toBe('Move');
    const move = [{ mode: 'Move' as const, startedAt: iso('12:58'), source: 'manual' as const }];
    expect(inferQuestTiming(walk, day, at('14:00'), { modeLog: move })).toBe('on_time');
    const call = { title: 'Call Mum', dueTime: '18:00' };
    const calendarEvents = [{ id: 'e', title: 'call mum', startIso: iso('18:05'), endIso: iso('18:30') }];
    expect(inferQuestTiming(call, day, at('18:40'), { calendarEvents })).toBe('on_time');
    expect(inferQuestTiming(call, day, at('18:40'), {})).toBe('late');
  });

  it('a tick by the due time, or on an untimed quest, is on time', () => {
    expect(inferQuestTiming(windDown, day, at('22:30'), {})).toBe('on_time');
    expect(inferQuestTiming({ title: 'Read' }, day, at('23:59'), {})).toBe('on_time');
  });
});
