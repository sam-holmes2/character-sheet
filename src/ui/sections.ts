import type { DomainViewKind } from './modals/DomainViewModal';

export type SectionId = 'quests' | 'skills' | 'enemies' | 'inventory';
type TabId = SectionId | Exclude<DomainViewKind, null> | 'achievements';
/** Tabs under the header: open each section's full pop-out (or switch page when navMode is 'pages'). */
export const SECTION_TABS = [
  { id: 'quests', label: 'Quests', onPage: true },
  { id: 'skills', label: 'Skills', onPage: true },
  { id: 'enemies', label: 'Enemies', onPage: true },
  { id: 'inventory', label: 'Inventory', onPage: true },
  { id: 'allies', label: 'Allies', onPage: false },
  { id: 'achievements', label: 'Achievements', onPage: false },
  { id: 'story', label: 'Story', onPage: false },
  { id: 'stats', label: 'Stats', onPage: false },
  { id: 'counters', label: 'Counters', onPage: false },
] as const satisfies readonly { id: TabId; label: string; onPage: boolean }[];
