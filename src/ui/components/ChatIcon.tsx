import { useId } from 'react';

const SPEAK = 'M10 11q-1-7 6-7.500 5 0 6 4.500L62 5q-1-3 3-3.500 6-.3 6.500 5.500.3 4-3.500 5l1.500 29q4 .5 4 5-.5 5.500-6 5.500L35 54 17 71l3.500-16-8 .5q-7-.3-7.500-6.500 0-4.500 5-5.500l1.500-13-3-3.500 2.500-4Z';
const REPLY = 'M39 41 72 37q8 0 8 8l-1.500 17q-.5 6-6 7l1.500 11-13-9.500-20 .5q-7 0-7.500-7Z';

/**
 * Chat as a two-way conversation (CS-510), drawn to sit beside the painted icons: a parchment speech bubble with the
 * curled corners and ink lines of the Quests and Sheet scrolls, answered by a blue enamel one. The dark outline keeps
 * the shape readable on bright and dark scenes; the glyph is decorative.
 */
export function ChatIcon() {
  const id = useId();
  return (
    <svg width="32" height="32" viewBox="0 0 84 84" stroke="#2b140a" strokeWidth="2.600" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-paper`} x1="0" y1="0" x2=".8" y2="1"><stop offset="0" stopColor="#fbe8bd" /><stop offset=".55" stopColor="#ecc78a" /><stop offset="1" stopColor="#c78a48" /></linearGradient>
        <linearGradient id={`${id}-enamel`} x1="0" y1="0" x2=".7" y2="1"><stop offset="0" stopColor="#6cc4ff" /><stop offset=".45" stopColor="#2a78e0" /><stop offset="1" stopColor="#123a94" /></linearGradient>
      </defs>
      <path data-bubble="reply" fill="#2a78e0" d={REPLY} />
      <path fill={`url(#${id}-enamel)`} d={REPLY} />
      <path fill="none" stroke="#a9e2ff" strokeWidth="2.200" d="M66 42l6-.5q3.500.3 3.300 4l-.6 6" />
      <path fill="none" stroke="#0d2a70" strokeWidth="1.800" d="M42 66l18-.5M66 65l6-2" />
      <path data-bubble="speak" fill="#ecc78a" d={SPEAK} />
      <path fill={`url(#${id}-paper)`} d={SPEAK} />
      <path fill="#c98a42" strokeWidth="2.200" d="M10 11q0 4.500 5.500 4.500 6 0 6.500-7.500-1-4.500-6-4.500-7 .5-6 7.500Z" />
      <path fill="#c98a42" strokeWidth="2.200" d="M62 5q.5 6.500 6 7 3.800-1 3.500-5-.5-5.800-6.500-5.500-4 .5-3 3.500Z" />
      <path fill="#c98a42" strokeWidth="2.200" d="M69.500 41q-6 .5-6 5.300.3 5 4 5.200 5.500 0 6-5.500 0-4.500-4-5Z" />
      <g fill="none" stroke="#8a5124" strokeWidth="1.700"><path d="M13.500 10q2 2 4.500-1M65.500 6.500q1.500 1.500 3.500-.5M67 46q1.500 1.800 3.500 0M17 50l12-.6M57 48l-15 .8M64 17l-3 4 2 3M13 33l4 1.500M60 38l3-1M21 57l-1 6" /></g>
      <path fill="none" stroke="#fff6d8" strokeWidth="2" d="M26 11.500 56 9.500M15 22l-.8 7" />
      <g fill="#3a1b0c" stroke="none"><path d="m24 32 5-5 5 4.500-5 6Zm12.500-.5 5-5 5 4.500-5 6Zm12.500-.5 5-5 5 4.500-5 6Z" /></g>
    </svg>
  );
}
