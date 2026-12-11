import aoeConfig from '../../config/aoe.json';
import artConfig from '../../config/art.json';
import botsConfig from '../../config/bots.json';
import buildingsConfig from '../../config/buildings.json';
import combatConfig from '../../config/combat.json';
import economyConfig from '../../config/economy.json';
import heroAssetsConfig from '../../config/heroAssets.json';
import heroSkillsConfig from '../../config/heroSkills.json';
import mapConfig from '../../config/map.json';
import researchConfig from '../../config/research.json';
import unitsConfig from '../../config/units.json';
import wavesConfig from '../../config/waves.json';

export const GAME_CONFIG = {
  economy: economyConfig,
  buildings: buildingsConfig,
  combat: combatConfig,
  units: unitsConfig,
  research: researchConfig,
  waves: wavesConfig,
  map: mapConfig,
  art: artConfig,
  aoe: aoeConfig,
  bots: botsConfig,
  heroAssets: heroAssetsConfig,
  heroSkills: heroSkillsConfig,
} as const;

export type GameConfig = typeof GAME_CONFIG;
