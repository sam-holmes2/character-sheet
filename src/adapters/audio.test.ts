import { afterEach, expect, test, vi } from 'vitest';
import { playLevelDing, playXpBubble } from './audio';

/** CS-6: a slider release spent ~410ms opening an AudioContext inside its pointerup handler. */
afterEach(() => {
  vi.unstubAllGlobals();
});

test('sounds open no AudioContext inside the input handler, only after the next frame', () => {
  const frames: (() => void)[] = [];
  const timers: (() => void)[] = [];
  const opened = vi.fn();
  class FakeContext {
    state = 'running';
    currentTime = 0;
    destination = {};
    constructor() { opened(); }
    createOscillator() { return { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start() {}, stop() {} }; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {} }, connect() {} }; }
    resume() { return Promise.resolve(); }
  }
  vi.stubGlobal('window', { AudioContext: FakeContext, requestAnimationFrame: (f: () => void) => frames.push(f) });
  vi.stubGlobal('setTimeout', (f: () => void) => timers.push(f));

  playXpBubble();
  playLevelDing();
  expect(opened).not.toHaveBeenCalled();
  frames.splice(0).forEach((f) => f());
  expect(opened).not.toHaveBeenCalled();
  timers.splice(0).forEach((f) => f());
  expect(opened).toHaveBeenCalledTimes(1);
});
