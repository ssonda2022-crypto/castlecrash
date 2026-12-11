import buildingsConfig from '../../config/buildings.json';
import type { SupportTransitState } from './supportPath';

export type Direction = 'N' | 'E' | 'S' | 'W';

export const DIRECTIONS: readonly Direction[] = ['N', 'E', 'S', 'W'] as const;

export const DIRECTION_LABELS: Record<Direction, string> = {
  N: '북(N)',
  E: '동(E)',
  S: '남(S)',
  W: '서(W)',
};

export type TeamId = 'blue' | 'red';

export type Phase = 'BUILD' | 'COMBAT' | 'SETTLEMENT' | 'GAME_OVER';

export type TimeOfDay = 'DAY' | 'NIGHT';

export type ReinforcePriority = 'NEAREST' | 'HIGHEST_THREAT';

export type SoldierAttackIncomeMode = 'none' | 'next_round' | 'cumulative';

export type CourtyardBuildingType = 'barracks' | 'researchLab' | 'repairCenter';

export type BarracksMode = 'DEFEND' | 'ATTACK';

export type BarracksColumns = 'left' | 'right' | 'all';

export interface BarracksOrder {
  mode: BarracksMode;
  direction: Direction;
  columns: BarracksColumns;
}

export interface BuildingActionRecord {
  kind: 'BUILD' | 'UPGRADE';
  cost: number;
}

export type ResearchTrackId =
  | 'troop'
  | 'tower'
  | 'castle'
  | 'economy'
  | 'hero'
  | 'mobility';

export type ResearchProgress = Record<ResearchTrackId, number>;

export interface ResearchMultipliers {
  troop: number;
  hero: number;
  tower: number;
  castle: number;
  troopHpMult: number;
  troopAtkMult: number;
  troopDefenseAdd: number;
  towerDamageMult: number;
  towerAttackSpeedMult: number;
  wallHpMult: number;
  innerRepairPerRound: number;
  innerMaxHpAdd: number;
  workerManaMult: number;
  baseGoldAdd: number;
  heroHpMult: number;
  heroAtkMult: number;
  heroDefenseAdd: number;
  heroMoveSpeedMult: number;
  heroSkillCycleReductionSec: number;
}

export interface WallState {
  direction: Direction;
  hp: number;
  maxHp: number;
  breached: boolean;
  towersDisabled: boolean;
}

export interface TowerSlotMeta {
  index: number; // 0..7
  label: string;
  isCorner: boolean;
  coveredDirections: readonly Direction[];
  adjacentFaces: readonly Direction[];
}

export const TOWER_SLOTS_META: readonly TowerSlotMeta[] =
  buildingsConfig.castle.towerSlots.map((slot) => ({
    index: slot.index,
    label: slot.label,
    isCorner: slot.isCorner,
    coveredDirections: slot.defendsDirections as Direction[],
    adjacentFaces: slot.adjacentFaces as Direction[],
  }));

export const DIRECTION_TOWER_SLOT_INDICES: Record<Direction, readonly [number, number, number]> = {
  N: [0, 1, 2],
  E: [2, 3, 4],
  S: [4, 5, 6],
  W: [6, 7, 0],
};

export type CornerTowerStopRule = 'any' | 'all';

export function getCornerTowerStopRule(): CornerTowerStopRule {
  return buildingsConfig.castle.cornerTowerStopRule === 'all' ? 'all' : 'any';
}

export function isTowerSlotDisabled(
  player: PlayerState,
  slotIndex: number
): boolean {
  const meta = TOWER_SLOTS_META[slotIndex];
  if (!meta) return true;
  if (!meta.isCorner) {
    return meta.adjacentFaces.some((face) => player.walls[face].towersDisabled);
  }
  const rule = getCornerTowerStopRule();
  return rule === 'any'
    ? meta.adjacentFaces.some((face) => player.walls[face].towersDisabled)
    : meta.adjacentFaces.every((face) => player.walls[face].towersDisabled);
}

export interface TowerSlotState {
  index: number; // 0..7 (8 slots total, 3 per side with shared corners)
  coveredDirections: readonly Direction[];
  adjacentFaces: readonly Direction[];
  isCorner: boolean;
  towerType: string | null;
  level: number;
  evolutionId: string | null;
  builtRound: number | null;
  investedGold: number;
  thisRoundActions: BuildingActionRecord[];
}

export interface CourtyardSlotState {
  index: number; // 0..7 (8 slots in inner courtyard)
  buildingType: CourtyardBuildingType | null;
  level: number; // 0 when empty, 1..8 when built
  builtRound: number | null;
  investedGold: number;
  thisRoundActions: BuildingActionRecord[];
  barracksOrder: BarracksOrder;
}

export type CombatUnitBehaviorState =
  | 'APPROACHING'
  | 'DEFENDING_HOLD'
  | 'SUPPORT_TRANSIT'
  | 'ENGAGING_UNIT'
  | 'ATTACKING_WALL'
  | 'BREACHING_TO_KEEP'
  | 'ATTACKING_KEEP';

export type UnitAssetKind = 'hero';

export type UnitAssignmentState = 'DEFENDING' | 'DISPATCHED' | 'FALLEN' | 'RESTING';

export interface UnitAsset {
  assetId: number;
  kind: UnitAssetKind;
  unitTypeId: string;
  purchasePrice: number;
  convertible: boolean;
  assignment: UnitAssignmentState;
  restRoundsRemaining: number;
  deploySlot?: {
    dir: Direction;
    row: number;
    lane: number;
  };
  acquiredRound: number;
  purchasedThisRound: boolean;
}

export interface CombatUnitState {
  id: number;
  assetId?: number;
  team: 'ally' | 'enemy';
  kind: 'infantry';
  isPlayerAttackSoldier: boolean;
  ownerTeam?: TeamId;
  sourceBarracksIndex?: number;
  reachedWall?: boolean;
  direction: Direction;
  lane: number;
  deployDir?: Direction;
  deployRow?: number;
  deployLane?: number;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  defense: number;
  attack: number;
  attackIntervalSec: number;
  speedMps: number;
  swayPhase: number;
  spawnDelaySec: number;
  spawned: boolean;
  distAlongCurve: number;
  state: CombatUnitBehaviorState;
  attackCooldownSec: number;
  engagedTargetId: number | null;
  supportTransit?: SupportTransitState | null;
  isSupporting?: boolean;
  lastHitTimeSec?: number;
  lastAttackTimeSec?: number;
}

export interface TowerShotEvent {
  id: number;
  slotIndex: number; // -1 for central tower, 0..7 for perimeter tower
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  timeSec: number;
}

export interface RecentDeathEvent {
  id: number;
  team: 'ally' | 'enemy';
  x: number;
  z: number;
  yaw: number;
  timeSec: number;
}

export interface RoundSettlementSummary {
  round: number;
  kills: number;
  npcKills: number;
  enemySoldierKills: number;
  wallDamageTaken: number;
  innerDamageTaken: number;
  baseGoldEarned: number;
  killGoldEarned: number;
  npcKillGoldEarned: number;
  enemySoldierKillGoldEarned: number;
  soldierAttackIncomeEarned: number;
  siegeBonusGoldEarned: number;
  totalGoldEarned: number;
  manaEarned: number;
  researchInnerRepairApplied: number;
  timeoutTriggered: boolean;
  timeoutDamageApplied: number;
  mopUpTriggered: boolean;
  combatDurationSec: number;
}

export interface CombatMetricsLog {
  combatElapsedSec: number;
  firstContactSec: number | null;
  wallBreachedAt: Partial<Record<Direction, number>>;
  adjacentSupportArrivalSec: number | null;
  oppositeSupportArrivalSec: number | null;
}

export type MercenaryDeploymentGrid = Record<Direction, number[][]>; // [row 0..2][lane 0..3]

export interface BuildSpendTracker {
  spendTotals: {
    tower: number;
    barracks: number;
    workers: number;
    other: number;
  };
  attackSoldiersSentTotal: number;
  attackSoldiersReachedWallTotal: number;
  attackBarracksFractionSum: number;
  attackBarracksRounds: number;
}

export interface PlayerState {
  team: TeamId;
  name: string;
  innerHp: number;
  innerMaxHp: number;
  walls: Record<Direction, WallState>;
  lastRoundEndWallHp: Record<Direction, number>;
  towerSlots: TowerSlotState[];
  courtyardSlots: CourtyardSlotState[];
  gold: number;
  mana: number;
  workers: number;
  researchLevels: ResearchProgress;
  researchBoughtThisRound: boolean;
  heroUnlockedThisRound: boolean;
  unlockedHeroes: Record<string, boolean>;
  researchMultipliers: ResearchMultipliers;
  mercRawPermanentIncome: number;
  mercPermanentIncome: number;
  totalRepairedHp: number;
  reinforcePriority: ReinforcePriority;
  autoInstallArcherTowers: boolean;
  unitAssets: UnitAsset[]; // hero-only persistent asset container (Stage 4)
  buildTracking: BuildSpendTracker;
  units: CombatUnitState[];
  totalKills: number;
  collapsed: boolean;
  lastSettlement: RoundSettlementSummary | null;
  combatStats: CombatMetricsLog;
  centralTowerCooldownSec: number;
  centralTowerLastTarget: { x: number; z: number } | null;
  towerCooldowns: number[];
  towerShotEvents: TowerShotEvent[];
  wallLastHitAt: Partial<Record<Direction, number>>;
  recentDeaths: RecentDeathEvent[];
}

export interface NpcWavePreview {
  round: number;
  directions: Direction[];
  infantry: number;
  archer: number;
  vanguard: number;
  totalCount: number;
}

export type ClearReason = 'INNER_DESTROYED' | 'SURVIVED_MAX_ROUNDS' | 'MAX_ROUNDS_DRAW' | null;
export type WinnerId = TeamId | 'draw' | null;

export interface SimState {
  round: number;
  phase: Phase;
  phaseTimeRemaining: number;
  phaseDuration: number;
  timeOfDay: TimeOfDay;
  winner: WinnerId;
  clearReason: ClearReason;
  players: Record<TeamId, PlayerState>;
  nextNpcWave: NpcWavePreview;
}

export type SlotSelection =
  | {
      team: TeamId;
      kind: 'TOWER_SLOT';
      index: number;
    }
  | {
      team: TeamId;
      kind: 'COURTYARD_SLOT';
      index: number;
    };
