export interface CsCapabilities {
  cards: boolean;
  journalChat: boolean;
  storySources: boolean;
  aiUsage: boolean;
  wordCounts: boolean;
  modeSignal: boolean;
  pendingOps: boolean;
  workoutLog: boolean;
  localSheet: boolean;
  sensitiveWords?: string[];
  /** Name of the app a chat can be handed on to; the private add-on supplies it. */
  handoffApp?: string;
}

export const DEFAULT_CAPABILITIES: CsCapabilities = {
  cards: false,
  journalChat: false,
  storySources: false,
  aiUsage: false,
  wordCounts: false,
  modeSignal: false,
  pendingOps: false,
  workoutLog: false,
  localSheet: false,
};
