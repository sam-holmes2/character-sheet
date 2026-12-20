import { PAINTED_ART } from '../assets/artManifest';

/** One look per Mode, shared by the header and the mode menu. Scenes are original SVGs from scripts/gen-scenes.py.
 * Core 9 mode icons painted in public/assets/modes/ matching Tinkering and Admin (17 Dec 2026); Family/Painting placeholders remain. */
export const MODE_ART: Record<string, { icon: string; scene: string; colour: string }> = {
  Tinkering: { icon: PAINTED_ART.uiSettings, scene: 'hamlet', colour: '#d4a948' },
  Work: { icon: '/assets/modes/work.webp', scene: 'valley', colour: '#5a9db0' },
  Write: { icon: '/assets/modes/write.webp', scene: 'moon-lake', colour: '#a77ad8' },
  Move: { icon: '/assets/modes/move.webp', scene: 'sunrise-pass', colour: '#d0554a' },
  Gaming: { icon: '/assets/modes/gaming.webp', scene: 'dusk-ridge', colour: '#7cc05a' },
  Family: { icon: PAINTED_ART.roleSupport, scene: 'hamlet', colour: '#e8a04c' },
  Friends: { icon: '/assets/modes/friends.webp', scene: 'hamlet', colour: '#e07a5c' },
  Handpan: { icon: '/assets/modes/handpan.webp', scene: 'moon-lake', colour: '#4cb8c8' },
  Painting: { icon: PAINTED_ART.uiAppearance, scene: 'hamlet', colour: '#c878c0' },
  Create: { icon: PAINTED_ART.uiAppearance, scene: 'hamlet', colour: '#c878c0' },
  Driving: { icon: '/assets/modes/driving.webp', scene: 'valley', colour: '#8a9bb0' },
  Admin: { icon: PAINTED_ART.uiData, scene: 'valley', colour: '#b79559' },
  Rest: { icon: '/assets/modes/rest.webp', scene: 'night-camp', colour: '#3aa6a0' },
  Sleep: { icon: '/assets/modes/sleep.webp', scene: 'night-camp', colour: '#5b6fd0' },
};

export const IDLE_ICON = PAINTED_ART.uiHelp;

export type TimeOfDay = 'dawn' | 'day' | 'dusk' | 'night';

export function timeOfDay(now: Date): TimeOfDay {
  const h = now.getHours() + now.getMinutes() / 60;
  if (h >= 5.5 && h < 9) return 'dawn';
  if (h >= 9 && h < 17) return 'day';
  if (h >= 17 && h < 20.5) return 'dusk';
  return 'night';
}

/** The sky each scene is painted in. */
const SCENE_SKY: Record<string, 'day' | 'dusk' | 'night'> = {
  valley: 'day', hamlet: 'day', 'sunrise-pass': 'day', 'dusk-ridge': 'dusk', 'moon-lake': 'night', 'night-camp': 'night',
};

function clockScene(tod: TimeOfDay): string {
  return tod === 'night' ? 'night-camp' : tod === 'dusk' ? 'dusk-ridge' : tod === 'dawn' ? 'sunrise-pass' : 'valley';
}

/** The clock owns the sky (no night scene at midday). A mode's scene shows only when it is painted
 * in the same sky as the time of day; otherwise the clock's scene wins. */
export function sceneFor(mode: string | undefined, tod: TimeOfDay): string {
  const sky = tod === 'dawn' ? 'day' : tod;
  const modeScene = mode ? MODE_ART[mode]?.scene : undefined;
  return modeScene && SCENE_SKY[modeScene] === sky ? modeScene : clockScene(tod);
}

export function modeIcon(mode: string | undefined): string {
  return (mode && MODE_ART[mode]?.icon) || IDLE_ICON;
}
