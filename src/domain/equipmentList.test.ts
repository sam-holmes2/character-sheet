import { describe, expect, it } from 'vitest';
import { readEquipment } from './equipmentList';
import { buildFromEquipment, buildPlan, COOLDOWN, EXERCISES, WARMUP, type EquipmentId } from './exerciseLibrary';

const lib = (name: string) => EXERCISES.find((e) => e.name === name)!;

describe('equipment someone lists', () => {
  it.each<[string, EquipmentId[], string[]]>([
    ['', [], []],
    ['Nothing really, just the floor', [], []],
    ['a yoga mat', [], []],
    ['a chair', ['chair'], []],
    ['I’ve got two 10kg dumbbells, a chair and a trampoline', ['dumbbells', 'chair'], ['trampoline']],
    ['rucksack + stairs\nTRX', ['straps', 'step', 'backpack'], []],
    ['kettlebell, barbell but no bench', ['kettlebell', 'barbell'], []],
    ['pull-up bar & resistance bands', ['pullup-bar', 'bands'], []],
    ['gym membership', ['gym'], []],
    ['a full gym', ['gym'], []],
    ['no gym, just bands', ['bands'], []],
    ['a rowing machine, an old kayak', [], ['rowing machine', 'kayak']],
  ])('reads %j', (text, have, unknown) => {
    expect(readEquipment(text)).toEqual({ have, unknown, askGym: false });
  });

  it.each(['home gym', 'a work gym', 'the office gym', 'my gym', 'gym'])('asks what is in %j instead of assuming a leg press', (text) => {
    expect(readEquipment(text)).toEqual({ have: [], unknown: [], askGym: true });
    expect(readEquipment(`${text}, dumbbells`)).toEqual({ have: ['dumbbells'], unknown: [], askGym: true });
  });
});

describe('a workout built only from it', () => {
  it('mentions nothing in a name or cue that the exercise does not ask for', () => {
    const named: [RegExp, EquipmentId][] = [[/\bchair\b/i, 'chair'], [/\b(bag|backpack)\b/i, 'backpack'], [/\bband\b/i, 'bands'], [/\bstep\b(?! (back|your))/i, 'step'], [/\bbench\b/i, 'bench']];
    for (const e of EXERCISES) for (const [re, id] of named) if (re.test(`${e.name} ${e.cue}`)) expect(e.needs.length > 0 && e.needs.every((set) => set.includes(id) || set.includes('gym')), e.name).toBe(true);
    for (const e of [...WARMUP, ...COOLDOWN]) for (const [re] of named) expect(re.test(`${e.name} ${e.cue}`), e.name).toBe(false);
  });

  it.each([
    ['nothing at all', ['Bodyweight squat', 'Push-up', 'Glute bridge', 'Floor pull', 'Dead bug']],
    ['a chair', ['Sit to stand', 'Push-up', 'Glute bridge', 'Floor pull', 'Dead bug']],
    ['a rucksack, a chair', ['Backpack squat', 'Push-up', 'Backpack deadlift', 'Backpack row', 'Dead bug']],
    ['one kettlebell, gym rings, stairs, a kayak', ['Goblet squat', 'Kettlebell floor press', 'Kettlebell deadlift', 'One-arm kettlebell row', 'Dead bug']],
    ['TRX and a barbell', ['Bodyweight squat', 'Strap push-up', 'Barbell Romanian deadlift', 'Barbell row', 'Dead bug']],
  ])('turns %j into a workout', (text, names) => {
    expect(buildFromEquipment(readEquipment(text).have).main.map((e) => e.name)).toEqual(names);
  });

  it('still makes a plan for someone with nothing', () => {
    for (const w of buildPlan([], 2)) for (const e of w.main) expect(lib(e.name).needs).toEqual([]);
  });
});
