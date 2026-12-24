import { PAINTED_ART } from '../../assets/artManifest';
import { getAllyArt } from '../../assets/allyArt';
import type { KeyIdeaId } from '../../domain/keyIdeas';
import { resolveEnemyArt, resolveSkillArt, ROLE_ART, SECTION_EMBLEMS } from '../format';

/** A picture for each key idea, resolved through the shared art lists so it follows any art change. */
const ART: Record<KeyIdeaId, () => string> = {
  quests: () => SECTION_EMBLEMS.quests,
  skills: () => resolveSkillArt('bard', 1),
  enemies: () => resolveEnemyArt('dragon', 2),
  allies: () => getAllyArt('DogGolden') ?? '',
  weapons: () => PAINTED_ART.inventoryWeapon,
  armor: () => PAINTED_ART.inventoryArmor,
  mainQuest: () => PAINTED_ART.uiPriority,
  checkin: () => PAINTED_ART.uiTimer,
  xp: () => SECTION_EMBLEMS.stats,
  lead: () => ROLE_ART.Lead,
  dps: () => ROLE_ART.DPS,
  tank: () => ROLE_ART.Tank,
  support: () => ROLE_ART.Support,
};

export const ideaArt = (id: KeyIdeaId): string => ART[id]();
