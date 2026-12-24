/**
 * Everything that makes a Compass mode what it is to the person playing: its name, words, colours, picture and tone.
 * Renaming or repainting a mode is a change here and nowhere else. The keys are saved with people's answers, so they
 * stay as they are whatever the modes are called.
 */
import type { CompassMode } from './compass';

export interface ModeLook {
  name: string;
  line: string;
  /** Said instead of `line` on a hard day. */
  gentle?: string;
  done: string;
  /** What Gemini is told the mode is for. */
  tone: string;
  /** A name in PAINTED_ART. */
  picture: 'elementWater' | 'elementFire' | 'elementEarth' | 'elementAir' | 'roleSupport' | 'roleDPS' | 'roleTank' | 'roleLead';
  colours: { glow: string; deep: string; edge: string };
}

export const MODE_LOOKS: Record<CompassMode, ModeLook> = {
  water: {
    name: 'Water', line: 'Easy and fun', done: 'That was nice.', picture: 'elementWater', colours: { glow: '#2f86c9', deep: '#081a2b', edge: '#4f9ed6' },
    tone: 'easy, warm and fun. What they enjoy, people and animals they like, small wins, things to look forward to.',
  },
  fire: {
    name: 'Fire', line: 'Challenge me', gentle: 'Kept low today', done: 'Good. That took some honesty.', picture: 'elementFire', colours: { glow: '#d2571c', deep: '#210a05', edge: '#e07a3a' },
    tone: 'a coach who believes in them. What really matters, what they keep dodging, whether a quest is still worth it, one bold small step. Blunt about what they do, never about what they are. Never shame, guilt, streaks or time lost.',
  },
  earth: {
    name: 'Earth', line: 'What I stand on', done: 'Solid.', picture: 'elementEarth', colours: { glow: '#5f9638', deep: '#0f1a0a', edge: '#84b95a' },
    tone: 'what they believe, what keeps them steady, where they have been, the story they tell themselves.',
  },
  air: {
    name: 'Air', line: 'Clear my head', done: 'A bit more room up there.', picture: 'elementAir', colours: { glow: '#8d9fbd', deep: '#141a26', edge: '#a9b9d3' },
    tone: 'how things feel, parts of them, their past and future self, what they are undecided about.',
  },
};
