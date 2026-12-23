import { describe, expect, it } from 'vitest';
import { type HasPersonality, asksToChange, changeFromChat, depthOf, linesOf, PUSH_LINES, pushOf, STYLE_MAX, STYLE_PRESETS, togglePreset, withPush, withStyle } from './personality';

const preset = (label: string) => STYLE_PRESETS.find((p) => p.label === label)!.style;
const AT = '2026-12-22T18:00:00.000Z';

describe('personality', () => {
  it('reads depth and nudging from the lines, and the newest line wins', () => {
    expect([depthOf({ style: '' }), pushOf({ style: '' })]).toEqual(['light', 'gentle']);
    expect(STYLE_PRESETS.map((p) => pushOf({ style: p.style }))).toEqual(['gentle', 'gentle', 'steady', 'gentle', 'gentle', 'gentle', 'gentle']);
    expect(depthOf({ style: 'light and playful\ngo deep with me' })).toBe('deep');
    expect(depthOf({ style: 'go deep with me\nlighter please' })).toBe('light');
    for (const [line, push] of [['push me harder', 'firm'], ['don’t let me off', 'firm'], ['no nagging', 'gentle'], ['be gentler', 'gentle'], ['keep me on track', 'steady']]) expect(pushOf({ style: line }), line).toBe(push);
  });

  it('a preset swaps with the last preset and never touches their own lines, which still win', () => {
    const mine = 'Call me captain\nKeep it light';
    const coach = togglePreset(mine, preset('Coach'));
    const thinker = togglePreset(coach, preset('Clear thinker'));
    expect(linesOf(thinker)).toEqual([preset('Clear thinker'), 'Call me captain', 'Keep it light']);
    expect(depthOf({ style: thinker })).toBe('light');
    expect(togglePreset(thinker, preset('Clear thinker'))).toBe(mine);
  });

  it('Gentle, Steady and Firm show as one line that replaces itself', () => {
    const firm = withPush('Call me captain', 'firm');
    expect(pushOf({ style: firm })).toBe('firm');
    expect(linesOf(withPush(firm, 'steady'))).toEqual(['Call me captain', PUSH_LINES.steady]);
    for (const p of ['gentle', 'steady', 'firm'] as const) expect(pushOf({ style: withPush(firm, p) })).toBe(p);
  });

  it('chat adds only what they asked, in their own words, and leaves the rest word for word', () => {
    const c = { style: 'Call me captain\nSwear a bit' };
    const said = 'Long day. Also stop  swearing at me please';
    expect(changeFromChat(c, said, 'stop swearing at me', undefined)).toBe('Call me captain\nSwear a bit\nstop swearing at me');
    // A made-up quote is never saved as theirs: the message is, if it plainly asks.
    expect(changeFromChat(c, 'push me harder', 'A persistent coach who demands progress', undefined)).toBe('Call me captain\nSwear a bit\npush me harder');
    expect(changeFromChat(c, 'morning', 'Be a bit more serious', undefined)).toBe(c.style);
    expect(changeFromChat(c, 'can you be sure of that?', '', undefined)).toBe(c.style);
    // It takes over from Gentle, Steady or Firm.
    const pushed = changeFromChat({ style: withPush('Call me captain', 'gentle') }, 'push me harder', 'push me harder', undefined);
    expect(linesOf(pushed)).toEqual(['Call me captain', 'push me harder']);
    expect(pushOf({ style: pushed })).toBe('firm');
  });

  it('lighter or deeper shows as a line, only when they asked for it', () => {
    const light = changeFromChat({ style: 'Go deep with me' }, 'this is a bit much', '', 'light');
    expect(linesOf(light)).toHaveLength(2);
    expect(depthOf({ style: light })).toBe('light');
    expect(changeFromChat({ style: light }, 'keep it light', '', 'light')).toBe(light);
    expect(changeFromChat({ style: 'Go deep with me' }, 'morning', '', 'light')).toBe('Go deep with me');
    expect(changeFromChat({ style: 'Go deep with me' }, 'be more serious', '', 'light')).toBe('Go deep with me');
    // An older hidden choice becomes a line at the next change, so it is not lost.
    expect(depthOf({ style: changeFromChat({ style: 'Light', depth: 'deep' }, 'call me captain', 'call me captain', undefined) })).toBe('deep');
  });

  it('notices when a message may be asking the sheet to change', () => {
    for (const t of ['can you be a bit more serious with me', 'actually stop asking about the cat', 'push me harder on my songs will you', 'call me captain', 'don’t nag me', 'talk less']) expect(asksToChange(t), t).toBe(true);
    for (const t of ['morning', 'nah didnt do the verse', 'my boss called', 'we came second', 'it stopped raining']) expect(asksToChange(t), t).toBe(false);
  });

  it('never drops their words to make room, and keeps earlier versions', () => {
    const full = 'x'.repeat(STYLE_MAX);
    expect(withPush(full, 'firm')).toBe(full);
    expect(changeFromChat({ style: full }, 'call me captain, and go deeper', 'call me captain', 'deep')).toBe(full);
    const one = withStyle<HasPersonality>({ style: 'First' }, 'Second', AT);
    expect(withStyle(one, 'Second', AT)).toBe(one);
    expect(withStyle(one, '', AT).styleWas!.map((v) => v.style)).toEqual(['First', 'Second']);
  });
});
