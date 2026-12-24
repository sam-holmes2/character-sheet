let sharedCtx: AudioContext | null = null;
let audioMuted = false;

function getAudioContext(): AudioContext | null {
  if (audioMuted || typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedCtx) {
    sharedCtx = new Ctor();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function setAudioMuted(muted: boolean): void {
  audioMuted = muted;
}

export function isAudioMuted(): boolean {
  return audioMuted;
}

/**
 * CS-6: Chrome can take hundreds of milliseconds to open an AudioContext, and these sounds play from input
 * handlers (a Check-in slider release, a quest tick). Synthesis waits until the frame answering the input has
 * painted, so the sound never delays the response. One frame later is still inside the gesture's activation.
 */
function afterPaint(play: () => void): void {
  if (audioMuted || typeof window === 'undefined') return;
  if (typeof window.requestAnimationFrame !== 'function') {
    play();
    return;
  }
  window.requestAnimationFrame(() => setTimeout(play, 0));
}

/**
 * Plays a gentle rising bubbling arpeggio on XP gain.
 */
export function playXpBubble(): void {
  afterPaint(synthXpBubble);
}

function synthXpBubble(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const notes = [380, 510, 680];

  notes.forEach((freq, idx) => {
    const start = now + idx * 0.055;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, start);
    osc.frequency.exponentialRampToValueAtTime(freq * 1.28, start + 0.09);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.06, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.15);
  });
}

/**
 * Plays a resonant harmonic chime on level-up.
 */
export function playLevelDing(): void {
  afterPaint(synthLevelDing);
}

function synthLevelDing(): void {
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime;
  const partials = [
    { freq: 523.25, peak: 0.09, dur: 0.85 },
    { freq: 783.99, peak: 0.06, dur: 0.9 },
    { freq: 1046.5, peak: 0.05, dur: 1.05 },
  ];

  for (const p of partials) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(p.freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(p.peak, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + p.dur + 0.02);
  }
}
