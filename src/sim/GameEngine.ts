import { GAME_CONFIG } from './configLoader';
import {
  DERIVED_MAP,
  PERIMETER_TOWER_COORDS,
  PERIMETER_TOWER_HEIGHTS,
} from './mapDerived';
import {
  getCentralTowerDerivedRange,
  getCurvedPathLength,
  getCurveLengthToWallContact,
  sampleNpcApproachPosition,
} from './pathSampler';
import { createSupportTransitState, stepSupportTransit } from './supportPath';
import {
  BarracksColumns,
  BarracksOrder,
  CombatUnitState,
  CourtyardBuildingType,
  CourtyardSlotState,
  DIRECTIONS,
  Direction,
  MercenaryDeploymentGrid,
  NpcWavePreview,
  Phase,
  PlayerState,
  ReinforcePriority,
  ResearchMultipliers,
  ResearchProgress,
  ResearchTrackId,
  RoundSettlementSummary,
  SimState,
  SoldierAttackIncomeMode,
  TOWER_SLOTS_META,
  TeamId,
  TimeOfDay,
  TowerSlotState,
  UnitAsset,
  WallState,
  isTowerSlotDisabled,
} from './types';

function hashSeed(a: number, b: number, c: number): number {
  let x = (a * 374761393 + b * 668265263 + c * 2147483647) >>> 0;
  x = ((x ^ (x >>> 13)) * 1274126177) >>> 0;
  return (x ^ (x >>> 16)) >>> 0;
}

function rand01FromSeed(seed: number): number {
  const next = (seed * 1664525 + 1013904223) >>> 0;
  return next / 4294967296;
}

function getDirectionVector(dir: Direction): { dx: number; dz: number; rx: number; rz: number } {
  switch (dir) {
    case 'N':
      return { dx: 0, dz: -1, rx: 1, rz: 0 };
    case 'E':
      return { dx: 1, dz: 0, rx: 0, rz: 1 };
    case 'S':
      return { dx: 0, dz: 1, rx: -1, rz: 0 };
    case 'W':
      return { dx: -1, dz: 0, rx: 0, rz: -1 };
  }
}

function isOppositeDirections(a: Direction, b: Direction): boolean {
  return (
    (a === 'N' && b === 'S') ||
    (a === 'S' && b === 'N') ||
    (a === 'E' && b === 'W') ||
    (a === 'W' && b === 'E')
  );
}

export function createEmptyDeploymentGrid(): MercenaryDeploymentGrid {
  const makeMatrix = () => [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];
  return {
    N: makeMatrix(),
    E: makeMatrix(),
    S: makeMatrix(),
    W: makeMatrix(),
  };
}

export function cloneDeploymentGrid(grid: MercenaryDeploymentGrid): MercenaryDeploymentGrid {
  return {
    N: grid.N.map((r) => [...r]),
    E: grid.E.map((r) => [...r]),
    S: grid.S.map((r) => [...r]),
    W: grid.W.map((r) => [...r]),
  };
}

export function countDeploymentGrid(grid: MercenaryDeploymentGrid): number {
  let total = 0;
  for (const dir of DIRECTIONS) {
    for (const row of grid[dir]) {
      for (const n of row) total += n;
    }
  }
  return total;
}

export function computeEffectiveMercPermanentIncome(rawPrincipal: number): number {
  const raw = Math.max(0, rawPrincipal);
  const b = GAME_CONFIG.economy.mercIncomeBrackets;
  const tier1 = Math.min(raw, b.tier1CapRaw) * b.tier1Rate;
  const tier2 =
    Math.min(Math.max(0, raw - b.tier1CapRaw), b.tier2CapRaw - b.tier1CapRaw) * b.tier2Rate;
  const tier3 = Math.max(0, raw - b.tier2CapRaw) * b.tier3Rate;
  return Number((tier1 + tier2 + tier3).toFixed(2));
}

export function getBarracksProductionForLevel(level: number): number {
  if (level <= 0) return 0;
  const arr = GAME_CONFIG.buildings.barracks.productionByLevel;
  const idx = Math.max(0, Math.min(arr.length - 1, Math.floor(level) - 1));
  return arr[idx] ?? 0;
}

export function getBarracksUpgradeCostForNextLevel(currentLevel: number): number {
  const costs = GAME_CONFIG.buildings.barracks.upgradeCosts;
  if (currentLevel < 1 || currentLevel >= GAME_CONFIG.buildings.barracks.maxLevel) {
    return Infinity;
  }
  return costs[currentLevel] ?? Infinity;
}

export function getResearchLabUpgradeCostForNextLevel(currentLevel: number): number {
  const labCfg = GAME_CONFIG.buildings.productionBuildings.researchLab;
  if (currentLevel < 1 || currentLevel >= labCfg.maxLevel) {
    return Infinity;
  }
  return labCfg.upgradeCosts[currentLevel] ?? Infinity;
}

export function createInitialResearchLevels(): ResearchProgress {
  return {
    troop: 0,
    tower: 0,
    castle: 0,
    economy: 0,
    hero: 0,
    mobility: 0,
  };
}

export function createInitialUnlockedHeroes(): Record<string, boolean> {
  const costs = GAME_CONFIG.heroAssets.unlockManaCosts as Record<string, number>;
  const out: Record<string, boolean> = {};
  for (const [heroId, manaCost] of Object.entries(costs)) {
    out[heroId] = manaCost <= 0;
  }
  return out;
}

export function createInitialResearchMultipliers(): ResearchMultipliers {
  return {
    troop: 1.0,
    hero: 1.0,
    tower: 1.0,
    castle: 1.0,
    troopHpMult: 1.0,
    troopAtkMult: 1.0,
    troopDefenseAdd: 0,
    towerDamageMult: 1.0,
    towerAttackSpeedMult: 1.0,
    wallHpMult: 1.0,
    innerRepairPerRound: 0,
    innerMaxHpAdd: 0,
    workerManaMult: 1.0,
    baseGoldAdd: 0,
    heroHpMult: 1.0,
    heroAtkMult: 1.0,
    heroDefenseAdd: 0,
    heroMoveSpeedMult: 1.0,
    heroSkillCycleReductionSec: 0,
  };
}

export function getLanesForColumns(columns: BarracksColumns): number[] {
  if (columns === 'left') return [0, 1];
  if (columns === 'right') return [2, 3];
  return [0, 1, 2, 3];
}

export function distributeCountByRowWeights(
  total: number,
  weights: readonly number[] = GAME_CONFIG.buildings.barracks.rowDistribution
): number[] {
  const n = weights.length;
  const out = Array(n).fill(0);
  if (total <= 0 || n === 0) return out;
  const sumW = weights.reduce((a, b) => a + b, 0) || 1;
  const exact = weights.map((w) => (total * w) / sumW);
  let assigned = 0;
  for (let i = 0; i < n; i++) {
    out[i] = Math.floor(exact[i]);
    assigned += out[i];
  }
  let rem = total - assigned;
  while (rem > 0) {
    let bestIdx = 0;
    let bestFrac = -1;
    for (let i = 0; i < n; i++) {
      const frac = exact[i] - out[i];
      if (frac > bestFrac + 1e-9) {
        bestFrac = frac;
        bestIdx = i;
      }
    }
    out[bestIdx]++;
    rem--;
  }
  return out;
}

export function computeMitigatedDamage(
  attack: number,
  targetDefense: number,
  magicPenetration = GAME_CONFIG.combat.damageFormula.magicPenetration
): number {
  const { defenseScale, minDamage } = GAME_CONFIG.combat.damageFormula;
  const effectiveDef = Math.max(0, targetDefense * (1 - magicPenetration));
  const raw = (attack * defenseScale) / (defenseScale + effectiveDef);
  return Math.max(minDamage, raw);
}

function createInitialWalls(): Record<Direction, WallState> {
  const maxHp = GAME_CONFIG.buildings.castle.wallMaxHpPerSide;
  return {
    N: { direction: 'N', hp: maxHp, maxHp, breached: false, towersDisabled: false },
    E: { direction: 'E', hp: maxHp, maxHp, breached: false, towersDisabled: false },
    S: { direction: 'S', hp: maxHp, maxHp, breached: false, towersDisabled: false },
    W: { direction: 'W', hp: maxHp, maxHp, breached: false, towersDisabled: false },
  };
}

function createInitialLastEndWallHp(): Record<Direction, number> {
  const maxHp = GAME_CONFIG.buildings.castle.wallMaxHpPerSide;
  return { N: maxHp, E: maxHp, S: maxHp, W: maxHp };
}

function createInitialTowerSlots(): TowerSlotState[] {
  return TOWER_SLOTS_META.map((meta) => ({
    index: meta.index,
    coveredDirections: meta.coveredDirections,
    adjacentFaces: meta.adjacentFaces,
    isCorner: meta.isCorner,
    towerType: null,
    level: 0,
    evolutionId: null,
    builtRound: null,
    investedGold: 0,
    thisRoundActions: [],
  }));
}

function createInitialCourtyardSlots(): CourtyardSlotState[] {
  const count = GAME_CONFIG.buildings.castle.courtyardSlots;
  return Array.from({ length: count }, (_, index) => ({
    index,
    buildingType: null,
    level: 0,
    builtRound: null,
    investedGold: 0,
    thisRoundActions: [],
    barracksOrder: {
      mode: 'DEFEND',
      direction: DIRECTIONS[index % 4],
      columns: 'all',
    },
  }));
}

function createPlayerState(team: TeamId, name: string): PlayerState {
  return {
    team,
    name,
    innerHp: GAME_CONFIG.buildings.castle.innerMaxHp,
    innerMaxHp: GAME_CONFIG.buildings.castle.innerMaxHp,
    walls: createInitialWalls(),
    lastRoundEndWallHp: createInitialLastEndWallHp(),
    towerSlots: createInitialTowerSlots(),
    courtyardSlots: createInitialCourtyardSlots(),
    gold: GAME_CONFIG.economy.initialGold,
    mana: GAME_CONFIG.economy.mana.initial,
    workers: GAME_CONFIG.economy.workers.initial,
    researchLevels: createInitialResearchLevels(),
    researchBoughtThisRound: false,
    heroUnlockedThisRound: false,
    unlockedHeroes: createInitialUnlockedHeroes(),
    researchMultipliers: createInitialResearchMultipliers(),
    mercRawPermanentIncome: 0,
    mercPermanentIncome: 0,
    totalRepairedHp: 0,
    reinforcePriority: 'NEAREST',
    autoInstallArcherTowers: false,
    unitAssets: [],
    buildTracking: {
      spendTotals: { tower: 0, barracks: 0, workers: 0, other: 0 },
      attackSoldiersSentTotal: 0,
      attackSoldiersReachedWallTotal: 0,
      attackBarracksFractionSum: 0,
      attackBarracksRounds: 0,
    },
    units: [],
    totalKills: 0,
    collapsed: false,
    lastSettlement: null,
    combatStats: {
      combatElapsedSec: 0,
      firstContactSec: null,
      wallBreachedAt: {},
      adjacentSupportArrivalSec: null,
      oppositeSupportArrivalSec: null,
    },
    centralTowerCooldownSec: 0,
    centralTowerLastTarget: null,
    towerCooldowns: Array(8).fill(0),
    towerShotEvents: [],
    wallLastHitAt: {},
    recentDeaths: [],
  };
}

interface RoundCombatTracker {
  npcKills: number;
  enemySoldierKills: number;
  npcKillGold: number;
  enemySoldierKillGold: number;
  siegeBonusGold: number;
  wallDamage: number;
  innerDamage: number;
  attackSoldiersSentThisRound: number;
  startEnemyHp: number;
  lastAnyEnemyDamagedSec: number;
  mopUpTriggered: boolean;
  mopUpRemainingSec: number;
}

export interface GameEngineOptions {
  waveDirectionMode?: 'clockwise' | 'random';
  waveSeed?: number;
  ignoreRedIsland?: boolean;
  disableNpcWaves?: boolean;
  recordVisualEvents?: boolean;
  soldierAttackIncomeMode?: SoldierAttackIncomeMode;
  approachTimeSecOverride?: number;
  injectBlueIncomingMercs?: (round: number) => MercenaryDeploymentGrid;
}

export interface PublicTowerSummary {
  slotIndex: number;
  towerType: string;
  level: number;
}

export interface PublicCourtyardBuildingSummary {
  slotIndex: number;
  buildingType: CourtyardBuildingType;
  level: number;
  order: BarracksOrder | null;
}

export interface PublicPlayerView {
  team: TeamId;
  hiddenDuringBuild: boolean;
  innerHp: number;
  innerMaxHp: number;
  lastRoundEndWallHp: Record<Direction, number>;
  towers: PublicTowerSummary[];
  towerCount: number;
  courtyardBuildings: PublicCourtyardBuildingSummary[];
  workers: number;
  researchLabLevel: number;
  researchLevels: ResearchProgress;
  defenderCount: number | null;
  attackSoldiersSentThisRound: number | null;
}

export class GameEngine {
  private state: SimState;
  private readonly options: {
    waveDirectionMode: 'clockwise' | 'random';
    waveSeed: number;
    ignoreRedIsland: boolean;
    disableNpcWaves: boolean;
    recordVisualEvents: boolean;
    soldierAttackIncomeMode: SoldierAttackIncomeMode;
    approachTimeSecOverride?: number;
    injectBlueIncomingMercs?: (round: number) => MercenaryDeploymentGrid;
  };
  private nextUnitId = 1;
  private nextShotId = 1;
  private stepAccumSec = 0;
  private activeRoundAttackSpawns: Record<TeamId, number> = { blue: 0, red: 0 };
  private roundTrackers: Record<TeamId, RoundCombatTracker> = {
    blue: {
      npcKills: 0,
      enemySoldierKills: 0,
      npcKillGold: 0,
      enemySoldierKillGold: 0,
      siegeBonusGold: 0,
      wallDamage: 0,
      innerDamage: 0,
      attackSoldiersSentThisRound: 0,
      startEnemyHp: 0,
      lastAnyEnemyDamagedSec: 0,
      mopUpTriggered: false,
      mopUpRemainingSec: 0,
    },
    red: {
      npcKills: 0,
      enemySoldierKills: 0,
      npcKillGold: 0,
      enemySoldierKillGold: 0,
      siegeBonusGold: 0,
      wallDamage: 0,
      innerDamage: 0,
      attackSoldiersSentThisRound: 0,
      startEnemyHp: 0,
      lastAnyEnemyDamagedSec: 0,
      mopUpTriggered: false,
      mopUpRemainingSec: 0,
    },
  };

  constructor(options?: GameEngineOptions) {
    this.options = {
      waveDirectionMode: options?.waveDirectionMode ?? 'clockwise',
      waveSeed: options?.waveSeed ?? 1,
      ignoreRedIsland: options?.ignoreRedIsland ?? false,
      disableNpcWaves: options?.disableNpcWaves ?? false,
      recordVisualEvents: options?.recordVisualEvents ?? true,
      soldierAttackIncomeMode:
        options?.soldierAttackIncomeMode ??
        (GAME_CONFIG.economy.soldierAttackIncome.mode as SoldierAttackIncomeMode),
      approachTimeSecOverride: options?.approachTimeSecOverride,
      injectBlueIncomingMercs: options?.injectBlueIncomingMercs,
    };
    this.state = this.createInitialState();
  }

  private getApproachTimeSec(): number {
    return this.options.approachTimeSecOverride ?? GAME_CONFIG.combat.approachTimeSec;
  }

  private getMaxBattleSec(): number {
    return GAME_CONFIG.combat.maxBattleSec ?? GAME_CONFIG.economy.combatMaxDurationSec;
  }

  private getSoldierWalkSpeedMps(): number {
    const mult = GAME_CONFIG.combat.approachTimeMultipliers.soldier;
    return Number((DERIVED_MAP.approachLength / (this.getApproachTimeSec() * mult)).toFixed(3));
  }

  private createInitialState(): SimState {
    const initialRound = 1;
    const blue = createPlayerState('blue', '아군 성 (나)');
    const red = createPlayerState('red', '상대 성 (AI)');
    if (this.options.ignoreRedIsland) {
      red.collapsed = true;
    }
    return {
      round: initialRound,
      phase: 'BUILD',
      phaseTimeRemaining: GAME_CONFIG.economy.buildDurationSec,
      phaseDuration: GAME_CONFIG.economy.buildDurationSec,
      timeOfDay: this.getTimeOfDayForRound(initialRound),
      winner: null,
      clearReason: null,
      players: { blue, red },
      nextNpcWave: this.computeNpcWavePreview(initialRound),
    };
  }

  public reset(): void {
    this.nextUnitId = 1;
    this.nextShotId = 1;
    this.stepAccumSec = 0;
    this.activeRoundAttackSpawns = { blue: 0, red: 0 };
    this.roundTrackers = {
      blue: {
        npcKills: 0,
        enemySoldierKills: 0,
        npcKillGold: 0,
        enemySoldierKillGold: 0,
        siegeBonusGold: 0,
        wallDamage: 0,
        innerDamage: 0,
        attackSoldiersSentThisRound: 0,
        startEnemyHp: 0,
        lastAnyEnemyDamagedSec: 0,
        mopUpTriggered: false,
        mopUpRemainingSec: 0,
      },
      red: {
        npcKills: 0,
        enemySoldierKills: 0,
        npcKillGold: 0,
        enemySoldierKillGold: 0,
        siegeBonusGold: 0,
        wallDamage: 0,
        innerDamage: 0,
        attackSoldiersSentThisRound: 0,
        startEnemyHp: 0,
        lastAnyEnemyDamagedSec: 0,
        mopUpTriggered: false,
        mopUpRemainingSec: 0,
      },
    };
    this.state = this.createInitialState();
  }

  public getState(): SimState {
    return this.state;
  }

  public getTimeOfDayForRound(round: number): TimeOfDay {
    return round % 2 === 1 ? 'DAY' : 'NIGHT';
  }

  public computeNpcWavePreview(round: number): NpcWavePreview {
    if (this.options.disableNpcWaves) {
      return {
        round,
        directions: ['N'],
        infantry: 0,
        archer: 0,
        vanguard: 0,
        totalCount: 0,
      };
    }
    const waves = GAME_CONFIG.waves as typeof GAME_CONFIG.waves & {
      infantryQuadraticPerRound?: number;
      accelStartRound?: number;
      npcAccelStatScalePerRound?: number;
    };
    const order = waves.clockwiseOrder as Direction[];
    const primaryDir =
      this.options.waveDirectionMode === 'random'
        ? DIRECTIONS[hashSeed(this.options.waveSeed, round, 777) % DIRECTIONS.length]
        : order[(round - 1) % order.length];
    const directions: Direction[] = [primaryDir];

    const accelStart = waves.accelStartRound ?? 6;
    const roundsPastAccel = Math.max(0, round - accelStart);
    const accelCount = Math.floor(
      roundsPastAccel * roundsPastAccel * (waves.infantryQuadraticPerRound ?? 0)
    );
    const infantry = waves.baseInfantryCount + (round - 1) * waves.infantryPerRound + accelCount;
    const archer =
      round >= waves.archerStartRound
        ? 1 + (round - waves.archerStartRound) * waves.archerPerRound
        : 0;
    const vanguard =
      round >= waves.vanguardStartRound
        ? 1 + Math.floor((round - waves.vanguardStartRound) / 2) * waves.vanguardPerTwoRounds
        : 0;

    return {
      round,
      directions,
      infantry,
      archer,
      vanguard,
      totalCount: infantry + archer + vanguard,
    };
  }

  // =========================================================================
  // Shared Build-Phase Building / Barracks API (UI & Bots identical)
  // =========================================================================

  public buyTower(team: TeamId, slotIndex: number, towerType: 'archer' = 'archer'): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;
    const slot = player.towerSlots[slotIndex];
    if (!slot || slot.towerType !== null) return false;

    const cost = GAME_CONFIG.buildings.defenseTowers[towerType].cost;
    if (player.gold < cost) return false;

    player.gold -= cost;
    slot.towerType = towerType;
    slot.level = 1;
    slot.evolutionId = null;
    slot.builtRound = this.state.round;
    slot.investedGold = cost;
    slot.thisRoundActions = [{ kind: 'BUILD', cost }];
    player.buildTracking.spendTotals.tower += cost;
    return true;
  }

  public cancelTower(team: TeamId, slotIndex: number): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    const slot = player.towerSlots[slotIndex];
    if (!slot || !slot.towerType || slot.thisRoundActions.length === 0) return false;

    const action = slot.thisRoundActions.pop()!;
    player.gold += action.cost;
    player.buildTracking.spendTotals.tower = Math.max(
      0,
      player.buildTracking.spendTotals.tower - action.cost
    );

    if (action.kind === 'BUILD') {
      slot.towerType = null;
      slot.level = 0;
      slot.evolutionId = null;
      slot.builtRound = null;
      slot.investedGold = 0;
      slot.thisRoundActions = [];
    } else {
      slot.level = Math.max(1, slot.level - 1);
      slot.investedGold = Math.max(0, slot.investedGold - action.cost);
    }
    return true;
  }

  public buildCourtyardBuilding(
    team: TeamId,
    slotIndex: number,
    buildingType: CourtyardBuildingType
  ): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;
    const slot = player.courtyardSlots[slotIndex];
    if (!slot || slot.buildingType !== null) return false;

    const rules = GAME_CONFIG.buildings.castle.courtyardBuildingRules;
    const maxPerType = rules.maxPerType[buildingType] ?? 0;
    const ownedCount = player.courtyardSlots.filter(
      (s) => s.buildingType === buildingType
    ).length;
    if (ownedCount >= maxPerType) return false;

    const cost =
      buildingType === 'barracks'
        ? GAME_CONFIG.buildings.barracks.buildCost
        : GAME_CONFIG.buildings.productionBuildings[buildingType].baseCost;
    if (player.gold < cost) return false;

    player.gold -= cost;
    slot.buildingType = buildingType;
    slot.level = 1;
    slot.builtRound = this.state.round;
    slot.investedGold = cost;
    slot.thisRoundActions = [{ kind: 'BUILD', cost }];

    if (buildingType === 'barracks') {
      const nextNpcDir = this.state.nextNpcWave.directions[0] ?? 'N';
      slot.barracksOrder = {
        mode: 'DEFEND',
        direction: nextNpcDir,
        columns: 'all',
      };
      player.buildTracking.spendTotals.barracks += cost;
      this.refreshBuildPhaseDefenders(team);
    } else {
      player.buildTracking.spendTotals.other += cost;
    }

    return true;
  }

  public buildBarracks(team: TeamId, slotIndex: number): boolean {
    return this.buildCourtyardBuilding(team, slotIndex, 'barracks');
  }

  public upgradeCourtyardBuilding(team: TeamId, slotIndex: number): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;
    const slot = player.courtyardSlots[slotIndex];
    if (!slot || !slot.buildingType) return false;

    if (slot.buildingType === 'barracks') {
      const maxLevel = GAME_CONFIG.buildings.barracks.maxLevel;
      if (slot.level < 1 || slot.level >= maxLevel) return false;
      const upgradeCost = getBarracksUpgradeCostForNextLevel(slot.level);
      if (!Number.isFinite(upgradeCost) || player.gold < upgradeCost) return false;

      player.gold -= upgradeCost;
      slot.level += 1;
      slot.investedGold += upgradeCost;
      slot.thisRoundActions.push({ kind: 'UPGRADE', cost: upgradeCost });
      player.buildTracking.spendTotals.barracks += upgradeCost;
      this.refreshBuildPhaseDefenders(team);
      return true;
    }

    if (slot.buildingType === 'researchLab') {
      const labCfg = GAME_CONFIG.buildings.productionBuildings.researchLab;
      if (slot.level < 1 || slot.level >= labCfg.maxLevel) return false;
      const upgradeCost = getResearchLabUpgradeCostForNextLevel(slot.level);
      if (!Number.isFinite(upgradeCost) || player.gold < upgradeCost) return false;

      player.gold -= upgradeCost;
      slot.level += 1;
      slot.investedGold += upgradeCost;
      slot.thisRoundActions.push({ kind: 'UPGRADE', cost: upgradeCost });
      player.buildTracking.spendTotals.other += upgradeCost;
      return true;
    }

    return false;
  }

  public upgradeBarracks(team: TeamId, slotIndex: number): boolean {
    const slot = this.state.players[team]?.courtyardSlots[slotIndex];
    if (!slot || slot.buildingType !== 'barracks') return false;
    return this.upgradeCourtyardBuilding(team, slotIndex);
  }

  public upgradeResearchLab(team: TeamId): boolean {
    const player = this.state.players[team];
    const labSlot = player.courtyardSlots.find((s) => s.buildingType === 'researchLab');
    if (!labSlot) return false;
    return this.upgradeCourtyardBuilding(team, labSlot.index);
  }

  public cancelCourtyardAction(team: TeamId, slotIndex: number): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    const slot = player.courtyardSlots[slotIndex];
    if (!slot || !slot.buildingType || slot.thisRoundActions.length === 0) return false;

    const topAction = slot.thisRoundActions[slot.thisRoundActions.length - 1];
    if (slot.buildingType === 'researchLab') {
      if (
        topAction.kind === 'BUILD' &&
        (player.researchBoughtThisRound ||
          player.heroUnlockedThisRound ||
          this.getPurchasedResearchCount(team) > 0)
      ) {
        return false;
      }
      if (
        topAction.kind === 'UPGRADE' &&
        Object.values(player.researchLevels).some((lvl) => lvl >= 3)
      ) {
        return false;
      }
    }

    const wasBarracks = slot.buildingType === 'barracks';
    const action = slot.thisRoundActions.pop()!;
    player.gold += action.cost;
    if (wasBarracks) {
      player.buildTracking.spendTotals.barracks = Math.max(
        0,
        player.buildTracking.spendTotals.barracks - action.cost
      );
    } else {
      player.buildTracking.spendTotals.other = Math.max(
        0,
        player.buildTracking.spendTotals.other - action.cost
      );
    }

    if (action.kind === 'BUILD') {
      slot.buildingType = null;
      slot.level = 0;
      slot.builtRound = null;
      slot.investedGold = 0;
      slot.thisRoundActions = [];
    } else {
      slot.level = Math.max(1, slot.level - 1);
      slot.investedGold = Math.max(0, slot.investedGold - action.cost);
    }

    if (wasBarracks) {
      this.refreshBuildPhaseDefenders(team);
    }
    return true;
  }

  public getNextWorkerCost(team: TeamId): number {
    const player = this.state.players[team];
    const cfg = GAME_CONFIG.economy.workers;
    if (player.workers >= cfg.maxCount) return Infinity;
    return cfg.hireCostBase + cfg.hireCostStep * player.workers;
  }

  public hireWorker(team: TeamId): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;
    const cost = this.getNextWorkerCost(team);
    if (!Number.isFinite(cost) || player.gold < cost) return false;

    player.gold -= cost;
    player.workers += 1;
    player.buildTracking.spendTotals.workers += cost;
    return true;
  }

  public computeWorkerManaPerRound(player: PlayerState): number {
    const cfg = GAME_CONFIG.economy.workers;
    if (player.workers <= 0) return 0;
    const fullCount = Math.min(player.workers, cfg.fullEfficiencyLimit);
    const saturatedCount = Math.max(0, player.workers - cfg.fullEfficiencyLimit);
    const effectiveWorkers = fullCount + saturatedCount * cfg.saturatedEfficiencyRate;
    const raw =
      effectiveWorkers * cfg.baseManaPerWorker * player.researchMultipliers.workerManaMult;
    return Number(raw.toFixed(2));
  }

  public getResearchLabLevel(player: PlayerState): number {
    const lab = player.courtyardSlots.find((s) => s.buildingType === 'researchLab');
    return lab ? lab.level : 0;
  }

  public getPurchasedResearchCount(team: TeamId): number {
    const lvls = this.state.players[team].researchLevels;
    return (
      lvls.troop +
      lvls.tower +
      lvls.castle +
      lvls.economy +
      lvls.hero +
      lvls.mobility
    );
  }

  public buyResearch(team: TeamId, trackId: ResearchTrackId, level: number): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;

    const track = GAME_CONFIG.research.tracks.find((t) => t.id === trackId);
    if (!track || track.status !== 'active') return false;

    const currentLevel = player.researchLevels[trackId] ?? 0;
    if (level !== currentLevel + 1) return false;

    const tier = track.levels.find((l) => l.level === level);
    if (!tier) return false;

    if (this.getResearchLabLevel(player) < tier.requiredLabLevel) return false;
    if (player.mana + 1e-9 < tier.manaCost) return false;

    player.mana = Number(Math.max(0, player.mana - tier.manaCost).toFixed(2));
    player.researchLevels[trackId] = level;
    player.researchBoughtThisRound = true;

    const eff = tier.effects as Record<string, number | undefined>;
    const rm = player.researchMultipliers;

    if (eff.troopHpPct) rm.troopHpMult = Number((rm.troopHpMult + eff.troopHpPct).toFixed(4));
    if (eff.troopAtkPct) rm.troopAtkMult = Number((rm.troopAtkMult + eff.troopAtkPct).toFixed(4));
    if (eff.troopDefenseAdd) rm.troopDefenseAdd += eff.troopDefenseAdd;
    rm.troop = Number(((rm.troopHpMult + rm.troopAtkMult) * 0.5).toFixed(4));

    if (eff.towerDamagePct) {
      rm.towerDamageMult = Number((rm.towerDamageMult + eff.towerDamagePct).toFixed(4));
    }
    if (eff.towerAttackSpeedPct) {
      rm.towerAttackSpeedMult = Number(
        (rm.towerAttackSpeedMult + eff.towerAttackSpeedPct).toFixed(4)
      );
    }
    rm.tower = Number((rm.towerDamageMult * rm.towerAttackSpeedMult).toFixed(4));

    if (eff.wallHpPct) {
      rm.wallHpMult = Number((rm.wallHpMult + eff.wallHpPct).toFixed(4));
      rm.castle = rm.wallHpMult;
      const newWallMax = Math.round(
        GAME_CONFIG.buildings.castle.wallMaxHpPerSide * rm.wallHpMult
      );
      for (const dir of DIRECTIONS) {
        const wall = player.walls[dir];
        const delta = Math.max(0, newWallMax - wall.maxHp);
        wall.maxHp = newWallMax;
        wall.hp = Math.min(newWallMax, wall.hp + delta);
      }
    }
    if (eff.innerRepairPerRound) {
      rm.innerRepairPerRound += eff.innerRepairPerRound;
    }
    if (eff.innerMaxHpAdd) {
      rm.innerMaxHpAdd += eff.innerMaxHpAdd;
      player.innerMaxHp += eff.innerMaxHpAdd;
      player.innerHp = Math.min(player.innerMaxHp, player.innerHp + eff.innerMaxHpAdd);
    }

    if (eff.workerManaPct) {
      rm.workerManaMult = Number((rm.workerManaMult + eff.workerManaPct).toFixed(4));
    }
    if (eff.baseGoldPerRoundAdd) {
      rm.baseGoldAdd += eff.baseGoldPerRoundAdd;
    }

    if (trackId === 'troop') {
      this.refreshBuildPhaseDefenders(team);
    }
    return true;
  }

  public unlockHero(team: TeamId, heroId: string): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;

    const costs = GAME_CONFIG.heroAssets.unlockManaCosts as Record<string, number>;
    if (!(heroId in costs)) return false;
    if (player.unlockedHeroes[heroId]) return false;

    const cost = costs[heroId] ?? 0;
    if (cost > 0 && GAME_CONFIG.heroAssets.unlockRequiresLab && this.getResearchLabLevel(player) < 1) {
      return false;
    }
    if (player.mana + 1e-9 < cost) return false;

    player.mana = Number(Math.max(0, player.mana - cost).toFixed(2));
    player.unlockedHeroes[heroId] = true;
    if (cost > 0) {
      player.heroUnlockedThisRound = true;
    }
    return true;
  }

  public cancelBuildingAction(
    team: TeamId,
    slotKind: 'TOWER_SLOT' | 'COURTYARD_SLOT',
    slotIndex: number
  ): boolean {
    return slotKind === 'TOWER_SLOT'
      ? this.cancelTower(team, slotIndex)
      : this.cancelCourtyardAction(team, slotIndex);
  }

  public demolishBuilding(
    team: TeamId,
    slotKind: 'TOWER_SLOT' | 'COURTYARD_SLOT',
    slotIndex: number
  ): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;
    const refundRate = GAME_CONFIG.buildings.castle.courtyardBuildingRules.demolishRefundRate;

    if (slotKind === 'TOWER_SLOT') {
      const slot = player.towerSlots[slotIndex];
      if (!slot || slot.towerType === null) return false;
      if (slot.builtRound === null || slot.builtRound >= this.state.round) return false;

      const sameRoundCost = slot.thisRoundActions.reduce((s, a) => s + a.cost, 0);
      const priorInvested = Math.max(0, slot.investedGold - sameRoundCost);
      const refund = Math.round(priorInvested * refundRate + sameRoundCost);

      player.gold += refund;
      slot.towerType = null;
      slot.level = 0;
      slot.evolutionId = null;
      slot.builtRound = null;
      slot.investedGold = 0;
      slot.thisRoundActions = [];
      return true;
    }

    const slot = player.courtyardSlots[slotIndex];
    if (!slot || slot.buildingType === null) return false;
    if (slot.builtRound === null || slot.builtRound >= this.state.round) return false;

    const wasBarracks = slot.buildingType === 'barracks';
    const sameRoundCost = slot.thisRoundActions.reduce((s, a) => s + a.cost, 0);
    const priorInvested = Math.max(0, slot.investedGold - sameRoundCost);
    const refund = Math.round(priorInvested * refundRate + sameRoundCost);

    player.gold += refund;
    slot.buildingType = null;
    slot.level = 0;
    slot.builtRound = null;
    slot.investedGold = 0;
    slot.thisRoundActions = [];

    if (wasBarracks) {
      this.refreshBuildPhaseDefenders(team);
    }
    return true;
  }

  public setBarracksOrder(
    team: TeamId,
    slotIndex: number,
    order: Partial<BarracksOrder>
  ): boolean {
    if (this.state.phase !== 'BUILD') return false;
    const player = this.state.players[team];
    if (player.collapsed) return false;
    const slot = player.courtyardSlots[slotIndex];
    if (!slot || slot.buildingType !== 'barracks') return false;

    slot.barracksOrder = {
      mode: order.mode ?? slot.barracksOrder.mode,
      direction: order.direction ?? slot.barracksOrder.direction,
      columns: order.columns ?? slot.barracksOrder.columns,
    };
    this.refreshBuildPhaseDefenders(team);
    return true;
  }

  /**
   * Shared dispatch income calculation hook for Stage 4 Hero assets (`heroAssets.json`).
   * Infantry in 3-A′ use `soldierAttackIncome` instead of fixed per-unit prices.
   */
  public grantDispatchIncome(team: TeamId, price: number): number {
    if (price <= 0) return this.state.players[team].mercPermanentIncome;
    const player = this.state.players[team];
    const rate = GAME_CONFIG.heroAssets.dispatchIncomeRate;
    player.mercRawPermanentIncome += price * rate;
    player.mercPermanentIncome = computeEffectiveMercPermanentIncome(
      player.mercRawPermanentIncome
    );
    return player.mercPermanentIncome;
  }

  public revokeDispatchIncome(team: TeamId, refundPrice: number): number {
    if (refundPrice <= 0) return this.state.players[team].mercPermanentIncome;
    const player = this.state.players[team];
    const rate = GAME_CONFIG.heroAssets.dispatchIncomeRate;
    player.mercRawPermanentIncome = Math.max(
      0,
      player.mercRawPermanentIncome - refundPrice * rate
    );
    player.mercPermanentIncome = computeEffectiveMercPermanentIncome(
      player.mercRawPermanentIncome
    );
    return player.mercPermanentIncome;
  }

  public getVisiblePlayerView(viewerTeam: TeamId, targetTeam: TeamId): PublicPlayerView {
    const target = this.state.players[targetTeam];
    const hideOrdersDuringBuild =
      GAME_CONFIG.economy.hideOpponentBuildSummary &&
      viewerTeam !== targetTeam &&
      this.state.phase === 'BUILD';

    const towers: PublicTowerSummary[] = [];
    for (const slot of target.towerSlots) {
      if (slot.towerType !== null) {
        towers.push({
          slotIndex: slot.index,
          towerType: slot.towerType,
          level: slot.level,
        });
      }
    }

    const courtyardBuildings: PublicCourtyardBuildingSummary[] = [];
    let defendSoldiers = 0;
    let attackSoldiers = 0;

    for (const slot of target.courtyardSlots) {
      if (slot.buildingType === null) continue;
      const prod =
        slot.buildingType === 'barracks' ? getBarracksProductionForLevel(slot.level) : 0;
      if (slot.buildingType === 'barracks') {
        if (slot.barracksOrder.mode === 'DEFEND') defendSoldiers += prod;
        else attackSoldiers += prod;
      }
      courtyardBuildings.push({
        slotIndex: slot.index,
        buildingType: slot.buildingType,
        level: slot.level,
        order:
          slot.buildingType === 'barracks' && !hideOrdersDuringBuild
            ? { ...slot.barracksOrder }
            : null,
      });
    }

    return {
      team: targetTeam,
      hiddenDuringBuild: hideOrdersDuringBuild,
      innerHp: target.innerHp,
      innerMaxHp: target.innerMaxHp,
      lastRoundEndWallHp: { ...target.lastRoundEndWallHp },
      towers,
      towerCount: towers.length,
      courtyardBuildings,
      workers: target.workers,
      researchLabLevel: this.getResearchLabLevel(target),
      researchLevels: { ...target.researchLevels },
      defenderCount: hideOrdersDuringBuild ? null : defendSoldiers,
      attackSoldiersSentThisRound: hideOrdersDuringBuild
        ? null
        : this.state.phase === 'BUILD'
        ? attackSoldiers
        : this.activeRoundAttackSpawns[targetTeam],
    };
  }

  // =========================================================================
  // Core Simulation Stepping
  // =========================================================================

  public step(dt: number): void {
    if (dt <= 0 || this.state.phase === 'GAME_OVER' || this.state.winner !== null) return;

    const fixedStep = GAME_CONFIG.combat.npcCombat.simFixedStepSec;
    this.stepAccumSec += dt;

    while (this.stepAccumSec >= fixedStep && this.state.winner === null) {
      this.stepAccumSec -= fixedStep;
      this.stepSingleTick(fixedStep);
      if (this.state.winner !== null) break;
    }
  }

  private stepSingleTick(stepDt: number): void {
    if (this.state.phase === 'GAME_OVER') return;

    if (this.state.phase === 'COMBAT') {
      this.stepCombatTick(stepDt);
      return;
    }

    this.state.phaseTimeRemaining -= stepDt;
    if (this.state.phaseTimeRemaining <= 0) {
      this.advancePhase();
    }
  }

  public skipToNextPhase(): void {
    if (this.state.phase === 'GAME_OVER') return;
    if (this.state.phase === 'COMBAT') {
      const fixedStep = GAME_CONFIG.combat.npcCombat.simFixedStepSec;
      let guard = 0;
      while (this.state.phase === 'COMBAT' && guard < 3000) {
        this.stepCombatTick(fixedStep);
        guard++;
      }
      return;
    }
    this.advancePhase();
  }

  private advancePhase(): void {
    const current: Phase = this.state.phase;
    if (current === 'BUILD') {
      this.startCombatPhase();
      return;
    }

    if (current === 'COMBAT') {
      this.finalizeCombatToSettlement(false);
      return;
    }

    if (current === 'SETTLEMENT') {
      this.startNextRound();
    }
  }

  private countPlayerBarracksModes(player: PlayerState): {
    totalBarracks: number;
    attackBarracks: number;
    attackProduction: number;
  } {
    let totalBarracks = 0;
    let attackBarracks = 0;
    let attackProduction = 0;
    for (const slot of player.courtyardSlots) {
      if (slot.buildingType === 'barracks' && slot.level > 0) {
        totalBarracks++;
        if (slot.barracksOrder.mode === 'ATTACK') {
          attackBarracks++;
          attackProduction += getBarracksProductionForLevel(slot.level);
        }
      }
    }
    return { totalBarracks, attackBarracks, attackProduction };
  }

  private startCombatPhase(): void {
    this.state.phase = 'COMBAT';
    const maxBattleSec = this.getMaxBattleSec();
    this.state.phaseDuration = maxBattleSec;
    this.state.phaseTimeRemaining = maxBattleSec;

    const wave = this.computeNpcWavePreview(this.state.round);
    this.state.nextNpcWave = wave;

    const blueModeSummary = this.countPlayerBarracksModes(this.state.players.blue);
    const redModeSummary = this.countPlayerBarracksModes(this.state.players.red);
    this.activeRoundAttackSpawns.blue = blueModeSummary.attackProduction;
    this.activeRoundAttackSpawns.red = redModeSummary.attackProduction;

    if (!this.state.players.blue.collapsed && blueModeSummary.totalBarracks > 0) {
      this.state.players.blue.buildTracking.attackBarracksFractionSum +=
        blueModeSummary.attackBarracks / blueModeSummary.totalBarracks;
      this.state.players.blue.buildTracking.attackBarracksRounds += 1;
    }
    if (!this.state.players.red.collapsed && redModeSummary.totalBarracks > 0) {
      this.state.players.red.buildTracking.attackBarracksFractionSum +=
        redModeSummary.attackBarracks / redModeSummary.totalBarracks;
      this.state.players.red.buildTracking.attackBarracksRounds += 1;
    }

    for (const team of ['blue', 'red'] as const) {
      const player = this.state.players[team];
      const oppTeam: TeamId = team === 'blue' ? 'red' : 'blue';
      const oppPlayer = this.state.players[oppTeam];

      for (const slot of player.courtyardSlots) {
        slot.thisRoundActions = [];
      }
      for (const slot of player.towerSlots) {
        slot.thisRoundActions = [];
      }

      const sentFromThisTeam = player.collapsed
        ? 0
        : this.countPlayerBarracksModes(player).attackProduction;
      player.buildTracking.attackSoldiersSentTotal += sentFromThisTeam;

      this.roundTrackers[team] = {
        npcKills: 0,
        enemySoldierKills: 0,
        npcKillGold: 0,
        enemySoldierKillGold: 0,
        siegeBonusGold: 0,
        wallDamage: 0,
        innerDamage: 0,
        attackSoldiersSentThisRound: sentFromThisTeam,
        startEnemyHp: 0,
        lastAnyEnemyDamagedSec: 0,
        mopUpTriggered: false,
        mopUpRemainingSec: 0,
      };
      player.centralTowerCooldownSec = 0;
      player.centralTowerLastTarget = null;
      player.towerCooldowns = Array(8).fill(0);
      player.towerShotEvents = [];
      player.wallLastHitAt = {};
      player.recentDeaths = [];
      player.combatStats = {
        combatElapsedSec: 0,
        firstContactSec: null,
        wallBreachedAt: {},
        adjacentSupportArrivalSec: null,
        oppositeSupportArrivalSec: null,
      };

      for (const asset of player.unitAssets) {
        asset.purchasedThisRound = false;
      }
      player.researchBoughtThisRound = false;
      player.heroUnlockedThisRound = false;

      if (player.collapsed) {
        player.units = [];
      } else {
        const defenders = this.spawnDefendersFromBarracks(player);
        const npcAttackers = this.spawnNpcWaveUnitsForPlayer(team, wave);
        const oppAttackers = oppPlayer.collapsed
          ? []
          : this.spawnAttackSoldiersFromBarracks(oppPlayer, oppTeam, this.state.round);
        const injectedAttackers = this.options.injectBlueIncomingMercs && team === 'blue'
          ? this.spawnInjectedAttackGrid(
              this.options.injectBlueIncomingMercs(this.state.round),
              'red',
              this.state.round
            )
          : [];
        player.units = [...defenders, ...npcAttackers, ...oppAttackers, ...injectedAttackers];
        let startEnemyHp = 0;
        for (let i = 0; i < player.units.length; i++) {
          if (player.units[i].team === 'enemy') {
            startEnemyHp += player.units[i].maxHp;
          }
        }
        this.roundTrackers[team].startEnemyHp = startEnemyHp;
      }
    }
  }

  private spawnDefendersFromBarracks(player: PlayerState): CombatUnitState[] {
    const infantryBase = GAME_CONFIG.units.basicUnits.infantry;
    const rowDistances = GAME_CONFIG.combat.defenderDeploy.rowDistancesFromWallM;
    const wallD = DERIVED_MAP.wallDistance;
    const laneOffsets = DERIVED_MAP.laneOffsets;
    const speedMps = this.getSoldierWalkSpeedMps();
    const rm = player.researchMultipliers;
    const hpStat = Math.round(infantryBase.hp * rm.troopHpMult);
    const atkStat = Number((infantryBase.attack * rm.troopAtkMult).toFixed(2));
    const defStat = infantryBase.defense + rm.troopDefenseAdd;
    const units: CombatUnitState[] = [];

    // Aggregate counts into [dir][row][lane] across all DEFEND barracks for uniform spacing
    const grid = createEmptyDeploymentGrid();
    for (const slot of player.courtyardSlots) {
      if (
        slot.buildingType !== 'barracks' ||
        slot.level <= 0 ||
        slot.barracksOrder.mode !== 'DEFEND'
      ) {
        continue;
      }
      const total = getBarracksProductionForLevel(slot.level);
      if (total <= 0) continue;
      const dir = slot.barracksOrder.direction;
      const lanes = getLanesForColumns(slot.barracksOrder.columns);
      const rowCounts = distributeCountByRowWeights(total);
      let unitSeq = slot.index;
      for (let row = 0; row < rowCounts.length; row++) {
        for (let k = 0; k < rowCounts[row]; k++) {
          const lane = lanes[unitSeq % lanes.length];
          grid[dir][row][lane] += 1;
          unitSeq++;
        }
      }
    }

    for (const dir of DIRECTIONS) {
      const { dx, dz, rx, rz } = getDirectionVector(dir);
      const yaw = Math.atan2(dx, dz);
      for (let row = 0; row < 3; row++) {
        const rowDist = rowDistances[row] ?? rowDistances[0];
        for (let lane = 0; lane < 4; lane++) {
          const count = grid[dir][row][lane];
          if (count <= 0) continue;
          const laneOffset = laneOffsets[lane % laneOffsets.length];
          for (let k = 0; k < count; k++) {
            const colSpread =
              count > 1 ? ((k % 3) - (Math.min(count, 3) - 1) * 0.5) * 0.95 : 0;
            const rankSpread = count > 3 ? Math.floor(k / 3) * 0.95 : 0;
            const x = dx * (wallD + rowDist + rankSpread) + rx * (laneOffset + colSpread);
            const z = dz * (wallD + rowDist + rankSpread) + rz * (laneOffset + colSpread);

            units.push({
              id: this.nextUnitId++,
              team: 'ally',
              kind: 'infantry',
              isPlayerAttackSoldier: false,
              direction: dir,
              lane,
              deployDir: dir,
              deployRow: row,
              deployLane: lane,
              x,
              z,
              yaw,
              hp: hpStat,
              maxHp: hpStat,
              defense: defStat,
              attack: atkStat,
              attackIntervalSec: infantryBase.attackIntervalSec,
              speedMps,
              swayPhase: ((row * 7 + lane * 3 + k) % 12) * 0.52,
              spawnDelaySec: 0,
              spawned: true,
              distAlongCurve: 0,
              state: 'DEFENDING_HOLD',
              attackCooldownSec: 0,
              engagedTargetId: null,
              supportTransit: null,
              isSupporting: false,
            });
          }
        }
      }
    }
    return units;
  }

  private refreshBuildPhaseDefenders(team: TeamId): void {
    const player = this.state.players[team];
    if (this.state.phase === 'BUILD' && !player.collapsed) {
      player.units = this.spawnDefendersFromBarracks(player);
    }
  }

  private spawnNpcWaveUnitsForPlayer(_team: TeamId, wave: NpcWavePreview): CombatUnitState[] {
    if (this.options.disableNpcWaves || wave.totalCount <= 0) return [];

    const npcCfg = GAME_CONFIG.combat.npcCombat;
    const npcBase = GAME_CONFIG.units.basicUnits.npcInfantry ?? GAME_CONFIG.units.basicUnits.infantry;
    const wavesCfg = GAME_CONFIG.waves as typeof GAME_CONFIG.waves & {
      accelStartRound?: number;
      npcAccelStatScalePerRound?: number;
    };
    const accelStart = wavesCfg.accelStartRound ?? 6;
    const extraAccelRounds = Math.max(0, wave.round - accelStart);
    const roundScale =
      1 +
      (wave.round - 1) * wavesCfg.npcStatScalePerRound +
      extraAccelRounds * extraAccelRounds * (wavesCfg.npcAccelStatScalePerRound ?? 0);
    const laneCount = DERIVED_MAP.laneOffsets.length;
    const waveSeed = this.options.waveSeed;
    const approachTime = this.getApproachTimeSec();

    const total = wave.totalCount;
    const dirs = wave.directions;
    const units: CombatUnitState[] = [];

    for (let i = 0; i < total; i++) {
      const dir = dirs[i % dirs.length];
      const idxInDir = Math.floor(i / dirs.length);
      const lane = idxInDir % laneCount;
      const rankInLane = Math.floor(idxInDir / laneCount);
      const spawnDelaySec = rankInLane * npcCfg.laneSpawnIntervalSec;

      const seed = hashSeed(wave.round, waveSeed + 101, i + 1);
      const r1 = rand01FromSeed(seed);
      const r2 = rand01FromSeed(seed ^ 0x9e3779b9);

      const fullCurveDist = getCurvedPathLength(dir);
      const nominalSpeed = fullCurveDist / approachTime;
      const speedVar = 1 + (r1 - 0.5) * 2 * npcCfg.speedVariancePct;
      const speedMps = Number((nominalSpeed * speedVar).toFixed(4));

      const startSample = sampleNpcApproachPosition(dir, 0, lane, 0);
      const maxHp = Math.round(npcBase.hp * roundScale);
      const attack = Number((npcBase.attack * roundScale).toFixed(2));

      units.push({
        id: this.nextUnitId++,
        team: 'enemy',
        kind: 'infantry',
        isPlayerAttackSoldier: false,
        direction: dir,
        lane,
        x: startSample.pos.x,
        z: startSample.pos.z,
        yaw: Math.atan2(startSample.tangent.x, startSample.tangent.z),
        hp: maxHp,
        maxHp,
        defense: npcBase.defense,
        attack,
        attackIntervalSec: npcBase.attackIntervalSec,
        speedMps,
        swayPhase: r2 * Math.PI * 2,
        spawnDelaySec,
        spawned: spawnDelaySec <= 0,
        distAlongCurve: 0,
        state: 'APPROACHING',
        attackCooldownSec: 0,
        engagedTargetId: null,
      });
    }

    return units;
  }

  private spawnAttackSoldiersFromBarracks(
    attackerPlayer: PlayerState,
    ownerTeam: TeamId,
    round: number
  ): CombatUnitState[] {
    const npcCfg = GAME_CONFIG.combat.npcCombat;
    const infantryBase = GAME_CONFIG.units.basicUnits.infantry;
    const rowDelays = GAME_CONFIG.economy.mercRowSpawnDelaysSec;
    const rm = attackerPlayer.researchMultipliers;
    const hpStat = Math.round(infantryBase.hp * rm.troopHpMult);
    const atkStat = Number((infantryBase.attack * rm.troopAtkMult).toFixed(2));
    const defStat = infantryBase.defense + rm.troopDefenseAdd;
    const waveSeed = this.options.waveSeed;
    const approachTime = this.getApproachTimeSec();
    const units: CombatUnitState[] = [];
    let seq = 0;

    // Aggregate per (dir, row, lane) so lane queue stagger stays smooth
    const rankCounters = new Map<string, number>();

    for (const slot of attackerPlayer.courtyardSlots) {
      if (
        slot.buildingType !== 'barracks' ||
        slot.level <= 0 ||
        slot.barracksOrder.mode !== 'ATTACK'
      ) {
        continue;
      }
      const total = getBarracksProductionForLevel(slot.level);
      if (total <= 0) continue;

      const dir = slot.barracksOrder.direction;
      const lanes = getLanesForColumns(slot.barracksOrder.columns);
      const rowCounts = distributeCountByRowWeights(total);
      const fullCurveDist = getCurvedPathLength(dir);
      const nominalSpeed = fullCurveDist / approachTime;
      let laneCursor = slot.index;

      for (let row = 0; row < rowCounts.length; row++) {
        const baseDelay = rowDelays[row] ?? 0;
        for (let k = 0; k < rowCounts[row]; k++) {
          const lane = lanes[laneCursor % lanes.length];
          laneCursor++;
          seq++;

          const rankKey = `${dir}-${row}-${lane}`;
          const rankIdx = rankCounters.get(rankKey) ?? 0;
          rankCounters.set(rankKey, rankIdx + 1);

          const seed = hashSeed(round, waveSeed + 303 + row * 17 + lane, seq);
          const r1 = rand01FromSeed(seed);
          const r2 = rand01FromSeed(seed ^ 0x9e3779b9);

          const spawnDelaySec = baseDelay + rankIdx * npcCfg.laneSpawnIntervalSec;
          const speedVar = 1 + (r1 - 0.5) * 2 * npcCfg.speedVariancePct;
          const speedMps = Number((nominalSpeed * speedVar).toFixed(4));
          const startSample = sampleNpcApproachPosition(dir, 0, lane, 0);

          units.push({
            id: this.nextUnitId++,
            team: 'enemy',
            kind: 'infantry',
            isPlayerAttackSoldier: true,
            ownerTeam,
            sourceBarracksIndex: slot.index,
            reachedWall: false,
            direction: dir,
            lane,
            x: startSample.pos.x,
            z: startSample.pos.z,
            yaw: Math.atan2(startSample.tangent.x, startSample.tangent.z),
            hp: hpStat,
            maxHp: hpStat,
            defense: defStat,
            attack: atkStat,
            attackIntervalSec: infantryBase.attackIntervalSec,
            speedMps,
            swayPhase: r2 * Math.PI * 2,
            spawnDelaySec,
            spawned: spawnDelaySec <= 0,
            distAlongCurve: 0,
            state: 'APPROACHING',
            attackCooldownSec: 0,
            engagedTargetId: null,
          });
        }
      }
    }

    return units;
  }

  private spawnInjectedAttackGrid(
    orders: MercenaryDeploymentGrid,
    ownerTeam: TeamId,
    round: number
  ): CombatUnitState[] {
    const npcCfg = GAME_CONFIG.combat.npcCombat;
    const infantryBase = GAME_CONFIG.units.basicUnits.infantry;
    const rowDelays = GAME_CONFIG.economy.mercRowSpawnDelaysSec;
    const waveSeed = this.options.waveSeed;
    const approachTime = this.getApproachTimeSec();
    const units: CombatUnitState[] = [];
    let seq = 0;

    for (const dir of DIRECTIONS) {
      const fullCurveDist = getCurvedPathLength(dir);
      const nominalSpeed = fullCurveDist / approachTime;
      for (let row = 0; row < 3; row++) {
        const baseDelay = rowDelays[row] ?? 0;
        for (let lane = 0; lane < 4; lane++) {
          const count = Math.max(0, Math.floor(orders[dir][row][lane] ?? 0));
          for (let k = 0; k < count; k++) {
            seq++;
            const seed = hashSeed(round, waveSeed + 503 + row * 17 + lane, seq);
            const r1 = rand01FromSeed(seed);
            const r2 = rand01FromSeed(seed ^ 0x9e3779b9);
            const spawnDelaySec = baseDelay + k * npcCfg.laneSpawnIntervalSec;
            const speedVar = 1 + (r1 - 0.5) * 2 * npcCfg.speedVariancePct;
            const speedMps = Number((nominalSpeed * speedVar).toFixed(4));
            const startSample = sampleNpcApproachPosition(dir, 0, lane, 0);
            units.push({
              id: this.nextUnitId++,
              team: 'enemy',
              kind: 'infantry',
              isPlayerAttackSoldier: true,
              ownerTeam,
              reachedWall: false,
              direction: dir,
              lane,
              x: startSample.pos.x,
              z: startSample.pos.z,
              yaw: Math.atan2(startSample.tangent.x, startSample.tangent.z),
              hp: infantryBase.hp,
              maxHp: infantryBase.hp,
              defense: infantryBase.defense,
              attack: infantryBase.attack,
              attackIntervalSec: infantryBase.attackIntervalSec,
              speedMps,
              swayPhase: r2 * Math.PI * 2,
              spawnDelaySec,
              spawned: spawnDelaySec <= 0,
              distAlongCurve: 0,
              state: 'APPROACHING',
              attackCooldownSec: 0,
              engagedTargetId: null,
            });
          }
        }
      }
    }
    return units;
  }

  private canTriggerMopUp(team: TeamId, player: PlayerState): boolean {
    const mopCfg = GAME_CONFIG.combat.mopUp;
    const tracker = this.roundTrackers[team];
    if (!mopCfg?.enabled || tracker.mopUpTriggered || player.collapsed) return false;
    const elapsed = player.combatStats.combatElapsedSec;
    if (elapsed < mopCfg.minElapsedSec) return false;
    if (elapsed - tracker.lastAnyEnemyDamagedSec < mopCfg.noDamageWindowSec) {
      return false;
    }

    let aliveCount = 0;
    let aliveHp = 0;
    let allNoRecentDmg = true;
    for (let i = 0; i < player.units.length; i++) {
      const u = player.units[i];
      if (u.team !== 'enemy' || u.hp <= 0) continue;
      aliveCount += 1;
      aliveHp += u.hp;
      if (!u.spawned) {
        allNoRecentDmg = false;
      } else {
        const lastHit = u.lastHitTimeSec ?? u.spawnDelaySec;
        if (elapsed - lastHit < mopCfg.noDamageWindowSec) {
          allNoRecentDmg = false;
        }
      }
    }
    if (aliveCount === 0 || !allNoRecentDmg) return false;
    const hpThreshold = tracker.startEnemyHp * mopCfg.maxRemainingHpRatio;
    return aliveCount <= mopCfg.maxRemainingEnemies || aliveHp <= hpThreshold;
  }

  private stepCombatTick(stepDt: number): void {
    this.state.phaseTimeRemaining -= stepDt;

    const blue = this.state.players.blue;
    const red = this.state.players.red;

    if (!blue.collapsed && !this.roundTrackers.blue.mopUpTriggered) {
      if (blue.units.some((u) => u.team === 'enemy' && u.hp > 0)) {
        this.stepIslandCombat('blue', blue, stepDt);
      }
    }
    if (!red.collapsed && !this.roundTrackers.red.mopUpTriggered) {
      if (red.units.some((u) => u.team === 'enemy' && u.hp > 0)) {
        this.stepIslandCombat('red', red, stepDt);
      }
    }

    const endOnRedCollapse =
      !this.options.ignoreRedIsland && GAME_CONFIG.combat.npcCombat.endGameOnRedCollapse;

    const blueLost = blue.innerHp <= 0;
    const redLost = !this.options.ignoreRedIsland && red.innerHp <= 0;

    if (blueLost && redLost) {
      this.state.phase = 'GAME_OVER';
      this.state.phaseTimeRemaining = 0;
      this.state.winner = 'draw';
      this.state.clearReason = 'INNER_DESTROYED';
      return;
    }

    if (blueLost) {
      this.state.phase = 'GAME_OVER';
      this.state.phaseTimeRemaining = 0;
      this.state.winner = 'red';
      this.state.clearReason = 'INNER_DESTROYED';
      return;
    }

    if (redLost) {
      red.collapsed = true;
      red.units = [];
      if (endOnRedCollapse) {
        this.state.phase = 'GAME_OVER';
        this.state.phaseTimeRemaining = 0;
        this.state.winner = 'blue';
        this.state.clearReason = 'INNER_DESTROYED';
        return;
      }
    }

    if (this.canTriggerMopUp('blue', blue)) {
      this.roundTrackers.blue.mopUpTriggered = true;
      this.roundTrackers.blue.mopUpRemainingSec = Math.max(0, this.state.phaseTimeRemaining);
    }
    if (this.canTriggerMopUp('red', red)) {
      this.roundTrackers.red.mopUpTriggered = true;
      this.roundTrackers.red.mopUpRemainingSec = Math.max(0, this.state.phaseTimeRemaining);
    }

    const blueDone =
      this.roundTrackers.blue.mopUpTriggered ||
      !blue.units.some((u) => u.team === 'enemy' && u.hp > 0);
    const redDone =
      red.collapsed ||
      this.roundTrackers.red.mopUpTriggered ||
      !red.units.some((u) => u.team === 'enemy' && u.hp > 0);

    if (blueDone && redDone) {
      this.finalizeCombatToSettlement(false, false);
      return;
    }

    if (blueDone) {
      let rem = Math.max(0, this.state.phaseTimeRemaining);
      while (
        rem > 0 &&
        !red.collapsed &&
        !this.roundTrackers.red.mopUpTriggered &&
        red.units.some((u) => u.team === 'enemy' && u.hp > 0)
      ) {
        const dt = Math.min(stepDt, rem);
        this.stepIslandCombat('red', red, dt);
        rem -= dt;
        this.state.phaseTimeRemaining = rem;
        if (red.innerHp <= 0) {
          red.collapsed = true;
          red.units = [];
          if (endOnRedCollapse) {
            this.state.phase = 'GAME_OVER';
            this.state.phaseTimeRemaining = 0;
            this.state.winner = 'blue';
            this.state.clearReason = 'INNER_DESTROYED';
            return;
          }
          break;
        }
        if (this.canTriggerMopUp('red', red)) {
          this.roundTrackers.red.mopUpTriggered = true;
          this.roundTrackers.red.mopUpRemainingSec = Math.max(0, rem);
          break;
        }
      }
      const redStillActive =
        !red.collapsed &&
        !this.roundTrackers.red.mopUpTriggered &&
        red.units.some((u) => u.team === 'enemy' && u.hp > 0);
      this.finalizeCombatToSettlement(false, rem <= 0 && redStillActive);
      return;
    }

    if (this.state.phaseTimeRemaining <= 0) {
      this.finalizeCombatToSettlement(!blueDone, !redDone);
    }
  }

  private selectSupportTargetDirection(
    player: PlayerState,
    fromDir: Direction,
    enemiesInDir: Record<Direction, number>
  ): Direction | null {
    const candidates = DIRECTIONS.filter((d) => d !== fromDir && enemiesInDir[d] > 0);
    if (candidates.length === 0) return null;

    let bestDir = candidates[0];
    let bestScore = -Infinity;

    for (const d of candidates) {
      const wall = player.walls[d];
      const hpLoss = wall.maxHp > 0 ? 1 - wall.hp / wall.maxHp : 1;
      const isOpp = isOppositeDirections(fromDir, d);

      let score = 0;
      if (player.reinforcePriority === 'NEAREST') {
        score = (isOpp ? 0 : 1000) + enemiesInDir[d] * 10 + (wall.breached ? 50 : hpLoss * 20);
      } else {
        score =
          (wall.breached ? 1000 : hpLoss * 500) +
          enemiesInDir[d] * 25 +
          (isOpp ? 0 : 5);
      }

      if (score > bestScore) {
        bestScore = score;
        bestDir = d;
      }
    }

    return bestDir;
  }

  private markAttackSoldierReachedWall(u: CombatUnitState): void {
    if (!u.isPlayerAttackSoldier || u.reachedWall || !u.ownerTeam) return;
    u.reachedWall = true;
    this.state.players[u.ownerTeam].buildTracking.attackSoldiersReachedWallTotal += 1;
  }

  private stepIslandCombat(team: TeamId, player: PlayerState, stepDt: number): void {
    const npcCfg = GAME_CONFIG.combat.npcCombat;
    player.combatStats.combatElapsedSec += stepDt;
    const elapsed = player.combatStats.combatElapsedSec;

    if (player.towerShotEvents.length > 0) {
      player.towerShotEvents = player.towerShotEvents.filter(
        (evt) => elapsed - evt.timeSec <= 0.25
      );
    }
    if (player.recentDeaths.length > 0) {
      player.recentDeaths = player.recentDeaths.filter(
        (evt) => elapsed - evt.timeSec <= 0.35
      );
    }

    const aliveEnemiesInDir: Record<Direction, number> = { N: 0, E: 0, S: 0, W: 0 };
    let aliveEnemiesTotal = 0;
    const aliveEnemies: CombatUnitState[] = [];
    const aliveAllies: CombatUnitState[] = [];
    for (let i = 0; i < player.units.length; i++) {
      const u = player.units[i];
      if (!u.spawned && elapsed >= u.spawnDelaySec) {
        u.spawned = true;
      }
      if (u.hp > 0) {
        if (u.team === 'enemy') {
          aliveEnemiesInDir[u.direction] += 1;
          aliveEnemiesTotal += 1;
          if (u.spawned) aliveEnemies.push(u);
        } else if (u.spawned) {
          aliveAllies.push(u);
        }
      }
    }

    const wallD = DERIVED_MAP.wallDistance;
    const gateHalfW = DERIVED_MAP.gateWidth * npcCfg.gateBreachFunnelWidthRatio * 0.5;
    const aggroR = npcCfg.aggroRadiusM;
    const defAggroR = npcCfg.defenderAggroRadiusM;
    const meleeRange = GAME_CONFIG.combat.defenderDeploy.meleeEngageRangeM;

    for (let i = 0; i < player.units.length; i++) {
      const u = player.units[i];
      if (!u.spawned || u.hp <= 0) continue;

      if (u.attackCooldownSec > 0) {
        u.attackCooldownSec = Math.max(0, u.attackCooldownSec - stepDt);
      }

      if (u.team === 'enemy') {
        const dir = u.direction;
        const { dx, dz, rx, rz } = getDirectionVector(dir);
        const wall = player.walls[dir];

        if (u.isPlayerAttackSoldier && !u.reachedWall) {
          const alongFromWall = u.x * dx + u.z * dz - wallD;
          if (alongFromWall <= 1.2) {
            this.markAttackSoldierReachedWall(u);
          }
        }

        let nearestAlly: CombatUnitState | null = null;
        let nearestAllyDist = aggroR;
        const wallBreached = wall.breached;
        for (let j = 0; j < aliveAllies.length; j++) {
          const other = aliveAllies[j];
          if (other.hp <= 0) continue;
          if (!wallBreached && other.state === 'SUPPORT_TRANSIT') continue;
          const adx = other.x - u.x;
          if (adx > nearestAllyDist || adx < -nearestAllyDist) continue;
          const adz = other.z - u.z;
          if (adz > nearestAllyDist || adz < -nearestAllyDist) continue;
          const d = Math.hypot(adx, adz);
          if (d <= nearestAllyDist) {
            nearestAllyDist = d;
            nearestAlly = other;
          }
        }

        if (nearestAlly) {
          u.state = 'ENGAGING_UNIT';
          u.engagedTargetId = nearestAlly.id;
          const vx = nearestAlly.x - u.x;
          const vz = nearestAlly.z - u.z;
          const len = Math.hypot(vx, vz) || 1;
          u.yaw = Math.atan2(vx, vz);
          if (len > meleeRange) {
            u.x += (vx / len) * u.speedMps * stepDt;
            u.z += (vz / len) * u.speedMps * stepDt;
          } else if (u.attackCooldownSec <= 0) {
            const dmg = computeMitigatedDamage(u.attack, nearestAlly.defense);
            nearestAlly.hp -= dmg;
            nearestAlly.lastHitTimeSec = elapsed;
            u.lastAttackTimeSec = elapsed;
            u.attackCooldownSec = u.attackIntervalSec;
            if (player.combatStats.firstContactSec === null) {
              player.combatStats.firstContactSec = Number(elapsed.toFixed(2));
            }
          }
          continue;
        }

        u.engagedTargetId = null;

        if (u.state === 'ENGAGING_UNIT') {
          u.state = wall.breached ? 'BREACHING_TO_KEEP' : 'APPROACHING';
        }

        if (u.state === 'APPROACHING') {
          u.distAlongCurve += u.speedMps * stepDt;
          const sway =
            Math.sin(elapsed * npcCfg.lateralSwayFrequencyRad + u.swayPhase) *
            npcCfg.lateralSwayAmplitudeM;
          const sample = sampleNpcApproachPosition(dir, u.distAlongCurve, u.lane, sway);
          u.x = sample.pos.x;
          u.z = sample.pos.z;
          u.yaw = Math.atan2(sample.tangent.x, sample.tangent.z);

          const contactCurveDist = getCurveLengthToWallContact(dir, npcCfg.wallContactOffsetM);
          const alongFromWall = u.x * dx + u.z * dz - wallD;
          if (u.distAlongCurve >= contactCurveDist || alongFromWall <= npcCfg.wallContactOffsetM) {
            if (player.combatStats.firstContactSec === null) {
              player.combatStats.firstContactSec = Number(elapsed.toFixed(2));
            }
            this.markAttackSoldierReachedWall(u);
            if (wall.breached) {
              u.state = 'BREACHING_TO_KEEP';
            } else {
              u.state = 'ATTACKING_WALL';
              u.attackCooldownSec = 0;
            }
          }
        } else if (u.state === 'ATTACKING_WALL') {
          this.markAttackSoldierReachedWall(u);
          if (wall.breached) {
            u.state = 'BREACHING_TO_KEEP';
          } else {
            u.yaw = Math.atan2(-dx, -dz);
            if (u.attackCooldownSec <= 0) {
              u.lastAttackTimeSec = elapsed;
              this.applyWallOrKeepHit(
                team,
                dir,
                u.attack,
                u.isPlayerAttackSoldier ? u.ownerTeam : undefined
              );
              u.attackCooldownSec = u.attackIntervalSec;
            }
          }
        } else if (u.state === 'BREACHING_TO_KEEP') {
          this.markAttackSoldierReachedWall(u);
          if (!wall.breached) {
            u.state = 'ATTACKING_WALL';
            continue;
          }
          const alongFromCenter = u.x * dx + u.z * dz;
          const across = u.x * rx + u.z * rz;
          let tx = 0;
          let tz = 0;
          if (alongFromCenter > wallD - 0.8) {
            const clampedGateAcross = Math.max(-gateHalfW, Math.min(gateHalfW, across));
            tx = dx * (wallD - 1.2) + rx * clampedGateAcross;
            tz = dz * (wallD - 1.2) + rz * clampedGateAcross;
          }
          const vx = tx - u.x;
          const vz = tz - u.z;
          const distToTarget = Math.hypot(vx, vz) || 0.001;
          u.x += (vx / distToTarget) * u.speedMps * stepDt;
          u.z += (vz / distToTarget) * u.speedMps * stepDt;
          u.yaw = Math.atan2(vx, vz);

          const distToKeep = Math.hypot(u.x, u.z);
          if (distToKeep <= npcCfg.keepAttackRadiusM) {
            u.state = 'ATTACKING_KEEP';
            u.attackCooldownSec = 0;
          }
        } else if (u.state === 'ATTACKING_KEEP') {
          this.markAttackSoldierReachedWall(u);
          u.yaw = Math.atan2(-u.x, -u.z);
          if (u.attackCooldownSec <= 0) {
            u.lastAttackTimeSec = elapsed;
            this.applyDirectKeepHit(team, u.attack, u.isPlayerAttackSoldier ? u.ownerTeam : undefined);
            u.attackCooldownSec = u.attackIntervalSec;
          }
        }
      } else {
        if (u.state === 'SUPPORT_TRANSIT' && u.supportTransit) {
          const prevX = u.x;
          const prevZ = u.z;

          const nearGateExit =
            u.supportTransit.waypointIndex >= u.supportTransit.waypoints.length - 1;
          let interceptEnemy: CombatUnitState | null = null;
          let interceptDist = defAggroR;
          for (let j = 0; j < aliveEnemies.length; j++) {
            const other = aliveEnemies[j];
            if (other.hp <= 0) continue;
            const insideCourtyard =
              Math.abs(other.x) < wallD - 0.3 && Math.abs(other.z) < wallD - 0.3;
            if (!insideCourtyard && !(nearGateExit && other.direction === u.supportTransit.toDir)) {
              continue;
            }
            const adx = other.x - u.x;
            if (adx > interceptDist || adx < -interceptDist) continue;
            const adz = other.z - u.z;
            if (adz > interceptDist || adz < -interceptDist) continue;
            const d = Math.hypot(adx, adz);
            if (d <= interceptDist) {
              interceptDist = d;
              interceptEnemy = other;
            }
          }

          if (interceptEnemy) {
            const isOpp = isOppositeDirections(u.supportTransit.fromDir, u.supportTransit.toDir);
            if (isOpp && player.combatStats.oppositeSupportArrivalSec === null) {
              player.combatStats.oppositeSupportArrivalSec = Number(elapsed.toFixed(2));
            } else if (!isOpp && player.combatStats.adjacentSupportArrivalSec === null) {
              player.combatStats.adjacentSupportArrivalSec = Number(elapsed.toFixed(2));
            }
            u.direction = u.supportTransit.toDir;
            u.supportTransit = null;
            u.state = 'ENGAGING_UNIT';
            u.engagedTargetId = interceptEnemy.id;
            continue;
          }

          if (aliveEnemiesInDir[u.supportTransit.toDir] === 0 && aliveEnemiesTotal > 0) {
            const nextDir = this.selectSupportTargetDirection(
              player,
              u.direction,
              aliveEnemiesInDir
            );
            if (nextDir && nextDir !== u.supportTransit.toDir) {
              u.supportTransit = createSupportTransitState(
                u.direction,
                nextDir,
                'soldier',
                player.walls,
                this.getApproachTimeSec()
              );
            }
          }

          const stillMoving = stepSupportTransit(u, u.supportTransit, stepDt);
          const mvx = u.x - prevX;
          const mvz = u.z - prevZ;
          if (Math.hypot(mvx, mvz) > 0.0005) {
            u.yaw = Math.atan2(mvx, mvz);
          }

          if (!stillMoving) {
            const isOpp = isOppositeDirections(u.supportTransit.fromDir, u.supportTransit.toDir);
            if (isOpp && player.combatStats.oppositeSupportArrivalSec === null) {
              player.combatStats.oppositeSupportArrivalSec = Number(elapsed.toFixed(2));
            } else if (!isOpp && player.combatStats.adjacentSupportArrivalSec === null) {
              player.combatStats.adjacentSupportArrivalSec = Number(elapsed.toFixed(2));
            }
            u.direction = u.supportTransit.toDir;
            u.supportTransit = null;
            u.state = 'DEFENDING_HOLD';
          }
          continue;
        }

        let nearestEnemy: CombatUnitState | null = null;
        let nearestDist = defAggroR;
        for (let j = 0; j < aliveEnemies.length; j++) {
          const other = aliveEnemies[j];
          if (other.hp <= 0) continue;
          const adx = other.x - u.x;
          if (adx > nearestDist || adx < -nearestDist) continue;
          const adz = other.z - u.z;
          if (adz > nearestDist || adz < -nearestDist) continue;
          const d = Math.hypot(adx, adz);
          if (d <= nearestDist) {
            nearestDist = d;
            nearestEnemy = other;
          }
        }

        if (!nearestEnemy && aliveEnemiesInDir[u.direction] > 0) {
          let bestOwnEnemy: CombatUnitState | null = null;
          let bestOwnDist = Infinity;
          for (let j = 0; j < aliveEnemies.length; j++) {
            const other = aliveEnemies[j];
            if (other.hp <= 0 || other.direction !== u.direction) {
              continue;
            }
            const d = Math.hypot(other.x - u.x, other.z - u.z);
            if (d < bestOwnDist) {
              bestOwnDist = d;
              bestOwnEnemy = other;
            }
          }
          if (
            bestOwnEnemy &&
            (bestOwnEnemy.state === 'ATTACKING_WALL' ||
              bestOwnEnemy.state === 'BREACHING_TO_KEEP' ||
              bestOwnEnemy.state === 'ATTACKING_KEEP' ||
              Math.hypot(bestOwnEnemy.x, bestOwnEnemy.z) <= wallD + 5.0)
          ) {
            nearestEnemy = bestOwnEnemy;
          }
        }

        if (nearestEnemy) {
          u.state = 'ENGAGING_UNIT';
          u.engagedTargetId = nearestEnemy.id;
          const vx = nearestEnemy.x - u.x;
          const vz = nearestEnemy.z - u.z;
          const len = Math.hypot(vx, vz) || 1;
          u.yaw = Math.atan2(vx, vz);
          if (len > meleeRange) {
            u.x += (vx / len) * u.speedMps * stepDt;
            u.z += (vz / len) * u.speedMps * stepDt;
          } else if (u.attackCooldownSec <= 0) {
            const dmg = computeMitigatedDamage(u.attack, nearestEnemy.defense);
            nearestEnemy.hp -= dmg;
            nearestEnemy.lastHitTimeSec = elapsed;
            this.roundTrackers[team].lastAnyEnemyDamagedSec = elapsed;
            u.lastAttackTimeSec = elapsed;
            u.attackCooldownSec = u.attackIntervalSec;
            if (player.combatStats.firstContactSec === null) {
              player.combatStats.firstContactSec = Number(elapsed.toFixed(2));
            }
          }
          continue;
        }

        u.engagedTargetId = null;
        u.state = 'DEFENDING_HOLD';

        if (aliveEnemiesInDir[u.direction] === 0 && aliveEnemiesTotal > 0) {
          const targetDir = this.selectSupportTargetDirection(
            player,
            u.direction,
            aliveEnemiesInDir
          );
          if (targetDir) {
            u.supportTransit = createSupportTransitState(
              u.direction,
              targetDir,
              'soldier',
              player.walls,
              this.getApproachTimeSec()
            );
            u.state = 'SUPPORT_TRANSIT';
            u.isSupporting = true;
          }
        }
      }
    }

    // Pairwise separation
    const spawnedIndices: number[] = [];
    for (let i = 0; i < player.units.length; i++) {
      const u = player.units[i];
      if (u.spawned && u.hp > 0 && u.state !== 'SUPPORT_TRANSIT') {
        spawnedIndices.push(i);
      }
    }
    if (spawnedIndices.length > 1) {
      const dispX = new Float32Array(player.units.length);
      const dispZ = new Float32Array(player.units.length);
      const sepR = npcCfg.separationRadiusM;
      const sepR2 = sepR * sepR;
      const sepStrength = npcCfg.separationStrength;

      for (let aIdx = 0; aIdx < spawnedIndices.length; aIdx++) {
        const i = spawnedIndices[aIdx];
        const a = player.units[i];
        for (let bIdx = aIdx + 1; bIdx < spawnedIndices.length; bIdx++) {
          const j = spawnedIndices[bIdx];
          const b = player.units[j];
          const ox = a.x - b.x;
          const oz = a.z - b.z;
          const d2 = ox * ox + oz * oz;
          if (d2 < sepR2) {
            const d = Math.sqrt(d2);
            let nx = 1;
            let nz = 0;
            if (d > 0.001) {
              nx = ox / d;
              nz = oz / d;
            } else {
              const ang = (i * 1.7 + j * 0.9) % (Math.PI * 2);
              nx = Math.cos(ang);
              nz = Math.sin(ang);
            }
            const push = Math.min(0.45 * stepDt, (sepR - d) * sepStrength * stepDt * 0.45);
            dispX[i] += nx * push;
            dispZ[i] += nz * push;
            dispX[j] -= nx * push;
            dispZ[j] -= nz * push;
          }
        }
      }

      const maxStepDisp = 1.4 * stepDt;
      for (let idx = 0; idx < spawnedIndices.length; idx++) {
        const i = spawnedIndices[idx];
        const u = player.units[i];
        let dxDisp = dispX[i];
        let dzDisp = dispZ[i];
        const dLen = Math.hypot(dxDisp, dzDisp);
        if (dLen > maxStepDisp && dLen > 0.0001) {
          dxDisp = (dxDisp / dLen) * maxStepDisp;
          dzDisp = (dzDisp / dLen) * maxStepDisp;
        }
        u.x += dxDisp;
        u.z += dzDisp;

        const { dx, dz } = getDirectionVector(u.direction);
        if (!player.walls[u.direction].breached) {
          const along = u.x * dx + u.z * dz;
          const minAlong = wallD + 0.85;
          if (u.team === 'enemy' && along < minAlong) {
            const corr = minAlong - along;
            u.x += dx * corr;
            u.z += dz * corr;
          } else if (u.team === 'ally' && along > wallD - 0.3 && along < minAlong) {
            const corr = minAlong - along;
            u.x += dx * corr;
            u.z += dz * corr;
          }
        }
      }
    }

    const towerDmgMult = player.researchMultipliers.towerDamageMult;
    const towerSpdMult = player.researchMultipliers.towerAttackSpeedMult;

    // 4a. Central Basic Tower (derived max wall contact distance + 1.5m)
    const centralCfg = GAME_CONFIG.buildings.centralTower;
    const centralRange = getCentralTowerDerivedRange().rangeM;
    player.centralTowerCooldownSec = Math.max(0, player.centralTowerCooldownSec - stepDt);
    player.centralTowerLastTarget = null;

    if (player.centralTowerCooldownSec <= 0) {
      let bestTarget: CombatUnitState | null = null;
      let bestPriority = 99;
      let bestScore = Infinity;

      for (let i = 0; i < aliveEnemies.length; i++) {
        const u = aliveEnemies[i];
        if (u.hp <= 0) continue;
        if (u.x > centralRange || u.x < -centralRange || u.z > centralRange || u.z < -centralRange) {
          continue;
        }
        const dist = Math.hypot(u.x, u.z);
        if (dist > centralRange) continue;

        const priority =
          u.state === 'ATTACKING_WALL'
            ? 0
            : u.state === 'ATTACKING_KEEP' || u.state === 'BREACHING_TO_KEEP'
            ? 1
            : 2;

        if (
          priority < bestPriority ||
          (priority === bestPriority && dist < bestScore)
        ) {
          bestPriority = priority;
          bestScore = dist;
          bestTarget = u;
        }
      }

      if (bestTarget) {
        const dmg = computeMitigatedDamage(centralCfg.damage * towerDmgMult, bestTarget.defense);
        bestTarget.hp -= dmg;
        bestTarget.lastHitTimeSec = elapsed;
        this.roundTrackers[team].lastAnyEnemyDamagedSec = elapsed;
        player.centralTowerCooldownSec = centralCfg.attackIntervalSec / towerSpdMult;
        player.centralTowerLastTarget = { x: bestTarget.x, z: bestTarget.z };
        if (this.options.recordVisualEvents) {
          player.towerShotEvents.push({
            id: this.nextShotId++,
            slotIndex: -1,
            fromX: 0,
            fromY: DERIVED_MAP.keepHeight + 1.2,
            fromZ: 0,
            toX: bestTarget.x,
            toY: 0.55,
            toZ: bestTarget.z,
            timeSec: elapsed,
          });
        }
      }
    }

    // 4b. Built Perimeter Archer Towers
    const archerCfg = GAME_CONFIG.buildings.defenseTowers.archer;
    const archerRange = DERIVED_MAP.laneSpacing * archerCfg.rangeLaneMultiplier;

    for (let slotIdx = 0; slotIdx < 8; slotIdx++) {
      const hasTower =
        player.autoInstallArcherTowers || player.towerSlots[slotIdx]?.towerType === 'archer';
      if (!hasTower) continue;

      player.towerCooldowns[slotIdx] = Math.max(
        0,
        (player.towerCooldowns[slotIdx] ?? 0) - stepDt
      );
      if (isTowerSlotDisabled(player, slotIdx)) continue;
      if (player.towerCooldowns[slotIdx] > 0) continue;

      const [tx, tz] = PERIMETER_TOWER_COORDS[slotIdx];
      const ty = (PERIMETER_TOWER_HEIGHTS[slotIdx] ?? 2.22) + 1.5;

      let nearestEnemy: CombatUnitState | null = null;
      let nearestDist = archerRange;
      for (let i = 0; i < aliveEnemies.length; i++) {
        const u = aliveEnemies[i];
        if (u.hp <= 0) continue;
        const adx = u.x - tx;
        if (adx > nearestDist || adx < -nearestDist) continue;
        const adz = u.z - tz;
        if (adz > nearestDist || adz < -nearestDist) continue;
        const d = Math.hypot(adx, adz);
        if (d <= nearestDist) {
          nearestDist = d;
          nearestEnemy = u;
        }
      }

      if (nearestEnemy) {
        const dmg = computeMitigatedDamage(archerCfg.damage * towerDmgMult, nearestEnemy.defense);
        nearestEnemy.hp -= dmg;
        nearestEnemy.lastHitTimeSec = elapsed;
        this.roundTrackers[team].lastAnyEnemyDamagedSec = elapsed;
        player.towerCooldowns[slotIdx] = archerCfg.attackIntervalSec / towerSpdMult;
        if (this.options.recordVisualEvents) {
          player.towerShotEvents.push({
            id: this.nextShotId++,
            slotIndex: slotIdx,
            fromX: tx,
            fromY: ty,
            fromZ: tz,
            toX: nearestEnemy.x,
            toY: 0.55,
            toZ: nearestEnemy.z,
            timeSec: elapsed,
          });
        }
      }
    }

    // 5. Cleanup dead units & tally kill rewards
    const npcKillReward = GAME_CONFIG.economy.npcKillGoldBase;
    const enemySoldierKillReward = GAME_CONFIG.economy.enemySoldierKillGold;
    const survivors: CombatUnitState[] = [];

    for (let i = 0; i < player.units.length; i++) {
      const u = player.units[i];
      if (u.hp <= 0) {
        if (this.options.recordVisualEvents) {
          player.recentDeaths.push({
            id: u.id,
            team: u.team,
            x: u.x,
            z: u.z,
            yaw: u.yaw,
            timeSec: elapsed,
          });
        }
        if (u.team === 'enemy') {
          player.totalKills += 1;
          if (u.isPlayerAttackSoldier) {
            this.roundTrackers[team].enemySoldierKills += 1;
            this.roundTrackers[team].enemySoldierKillGold += enemySoldierKillReward;
          } else {
            this.roundTrackers[team].npcKills += 1;
            this.roundTrackers[team].npcKillGold += npcKillReward;
          }
        }
      } else {
        survivors.push(u);
      }
    }
    player.units = survivors;
  }

  private creditAttackSoldierSiegeBonus(
    attackerOwnerTeam: TeamId | undefined,
    wallLost: number,
    innerLost: number
  ): void {
    if (!attackerOwnerTeam) return;
    const eco = GAME_CONFIG.economy;
    const tracker = this.roundTrackers[attackerOwnerTeam];
    const remainingCap = Math.max(0, eco.siegeBonusRoundCap - tracker.siegeBonusGold);
    if (remainingCap <= 0) return;

    const rawBonus =
      wallLost * eco.siegeWallDamageGoldPerHp + innerLost * eco.siegeInnerDamageGoldPerHp;
    tracker.siegeBonusGold += Math.min(remainingCap, rawBonus);
  }

  private applyWallOrKeepHit(
    team: TeamId,
    dir: Direction,
    damage: number,
    attackerOwnerTeam?: TeamId
  ): void {
    const player = this.state.players[team];
    const wall = player.walls[dir];
    const prevWallHp = wall.hp;
    const prevInnerHp = player.innerHp;

    this.applyDirectionAttackDamage(team, dir, damage);

    const wallLost = Math.max(0, prevWallHp - wall.hp);
    const innerLost = Math.max(0, prevInnerHp - player.innerHp);
    this.roundTrackers[team].wallDamage += wallLost;
    this.roundTrackers[team].innerDamage += innerLost;
    this.creditAttackSoldierSiegeBonus(attackerOwnerTeam, wallLost, innerLost);

    if (wallLost > 0) {
      player.wallLastHitAt[dir] = player.combatStats.combatElapsedSec;
    }

    if (wall.breached && player.combatStats.wallBreachedAt[dir] === undefined) {
      player.combatStats.wallBreachedAt[dir] = Number(
        player.combatStats.combatElapsedSec.toFixed(2)
      );
    }
  }

  private applyDirectKeepHit(
    team: TeamId,
    damage: number,
    attackerOwnerTeam?: TeamId
  ): void {
    const player = this.state.players[team];
    const prevInnerHp = player.innerHp;
    player.innerHp = Math.max(0, player.innerHp - damage);
    const innerLost = Math.max(0, prevInnerHp - player.innerHp);
    this.roundTrackers[team].innerDamage += innerLost;
    this.creditAttackSoldierSiegeBonus(attackerOwnerTeam, 0, innerLost);
  }

  private finalizeCombatToSettlement(blueTimeout: boolean, redTimeout = blueTimeout): void {
    const ratio = GAME_CONFIG.economy.timeoutHpToCastleDamageRatio;
    const eco = GAME_CONFIG.economy;
    const attackIncomeMode = this.options.soldierAttackIncomeMode;
    const round = this.state.round;
    const roundBaseIncome = eco.baseRoundIncome + (round - 1) * eco.incomePerRoundScale;
    const combatDurationSec = Number(
      Math.max(0, this.getMaxBattleSec() - Math.max(0, this.state.phaseTimeRemaining)).toFixed(2)
    );

    for (const team of ['blue', 'red'] as const) {
      const player = this.state.players[team];
      const tracker = this.roundTrackers[team];
      const isTimeout = team === 'blue' ? blueTimeout : redTimeout;
      const isMopUp = tracker.mopUpTriggered;
      let timeoutDmgTotal = 0;

      if (isMopUp && !player.collapsed && player.units.length > 0) {
        const hpByDir: Partial<Record<Direction, number>> = {};
        const dpsByDir: Partial<Record<Direction, number>> = {};
        const ownerDpsByDir: Partial<Record<Direction, Partial<Record<TeamId, number>>>> = {};
        for (const u of player.units) {
          if (u.team === 'enemy' && u.hp > 0) {
            const dir = u.direction;
            const unitDps = u.attack / Math.max(0.1, u.attackIntervalSec);
            hpByDir[dir] = (hpByDir[dir] ?? 0) + u.hp;
            dpsByDir[dir] = (dpsByDir[dir] ?? 0) + unitDps;
            if (u.isPlayerAttackSoldier && u.ownerTeam) {
              if (!ownerDpsByDir[dir]) ownerDpsByDir[dir] = {};
              ownerDpsByDir[dir]![u.ownerTeam] = (ownerDpsByDir[dir]![u.ownerTeam] ?? 0) + unitDps;
            }
          }
        }
        for (const dir of DIRECTIONS) {
          const sumHp = hpByDir[dir] ?? 0;
          const sumDps = dpsByDir[dir] ?? 0;
          if (sumHp > 0 || sumDps > 0) {
            const predictedDpsDmg = Math.round(sumDps * tracker.mopUpRemainingSec);
            const fallbackTimeoutDmg = Math.round(sumHp * ratio);
            const dmg = Math.max(predictedDpsDmg, fallbackTimeoutDmg);
            timeoutDmgTotal += dmg;
            if (dmg > 0) {
              const owners = ownerDpsByDir[dir];
              if (owners && sumDps > 0) {
                let remaining = dmg;
                for (const ownerTeam of ['blue', 'red'] as const) {
                  const oDps = owners[ownerTeam] ?? 0;
                  if (oDps > 0) {
                    const share = Math.min(remaining, Math.round(dmg * (oDps / sumDps)));
                    if (share > 0) {
                      this.applyWallOrKeepHit(team, dir, share, ownerTeam);
                      remaining -= share;
                    }
                  }
                }
                if (remaining > 0) {
                  this.applyWallOrKeepHit(team, dir, remaining);
                }
              } else {
                this.applyWallOrKeepHit(team, dir, dmg);
              }
            }
          }
        }
      } else if (isTimeout && !player.collapsed && player.units.length > 0) {
        const hpByDir: Partial<Record<Direction, number>> = {};
        for (const u of player.units) {
          if (u.team === 'enemy' && u.hp > 0) {
            hpByDir[u.direction] = (hpByDir[u.direction] ?? 0) + u.hp;
          }
        }
        for (const dir of DIRECTIONS) {
          const sumHp = hpByDir[dir] ?? 0;
          if (sumHp > 0) {
            const dmg = Math.round(sumHp * ratio);
            timeoutDmgTotal += dmg;
            this.applyWallOrKeepHit(team, dir, dmg);
          }
        }
      }

      for (const dir of DIRECTIONS) {
        player.lastRoundEndWallHp[dir] = player.walls[dir].hp;
      }

      // All regular soldiers despawn at round end (zero carryover). Hero UnitAssets persist across rounds.
      const nextAssets: UnitAsset[] = [];
      for (const asset of player.unitAssets) {
        if (asset.assignment === 'RESTING' && asset.restRoundsRemaining > 0) {
          asset.restRoundsRemaining -= 1;
          if (asset.restRoundsRemaining <= 0) {
            asset.assignment = 'DEFENDING';
          }
        }
        nextAssets.push(asset);
      }
      player.unitAssets = nextAssets;
      player.units = [];
      player.centralTowerLastTarget = null;
      player.towerShotEvents = [];
      player.recentDeaths = [];

      if (team === 'red' && player.innerHp <= 0) {
        player.collapsed = true;
      }

      // Compute Soldier Attack Income according to active mode
      let soldierAttackIncomeEarned = 0;
      if (!player.collapsed) {
        if (attackIncomeMode === 'next_round') {
          soldierAttackIncomeEarned = Math.min(
            eco.soldierAttackIncome.nextRoundCap,
            Math.round(
              tracker.attackSoldiersSentThisRound * eco.soldierAttackIncome.perSoldierNextRound
            )
          );
        } else if (attackIncomeMode === 'cumulative') {
          player.mercRawPermanentIncome +=
            tracker.attackSoldiersSentThisRound * eco.soldierAttackIncome.perSoldierCumulative;
          player.mercPermanentIncome = computeEffectiveMercPermanentIncome(
            player.mercRawPermanentIncome
          );
          soldierAttackIncomeEarned = Math.round(player.mercPermanentIncome);
        }
      }

      let researchInnerRepairApplied = 0;
      if (
        !player.collapsed &&
        player.innerHp > 0 &&
        player.innerHp < player.innerMaxHp &&
        player.researchMultipliers.innerRepairPerRound > 0
      ) {
        const prevInner = player.innerHp;
        player.innerHp = Math.min(
          player.innerMaxHp,
          player.innerHp + player.researchMultipliers.innerRepairPerRound
        );
        researchInnerRepairApplied = Math.round(player.innerHp - prevInner);
        player.totalRepairedHp += researchInnerRepairApplied;
      }

      const manaEarned = player.collapsed ? 0 : this.computeWorkerManaPerRound(player);
      if (manaEarned > 0) {
        player.mana = Number((player.mana + manaEarned).toFixed(2));
      }

      const baseGold = player.collapsed
        ? 0
        : Math.round(roundBaseIncome + player.researchMultipliers.baseGoldAdd);
      const npcKillGoldEarned = tracker.npcKillGold;
      const enemySoldierKillGoldEarned = tracker.enemySoldierKillGold;
      const killGoldEarned = npcKillGoldEarned + enemySoldierKillGoldEarned;
      const siegeBonusGoldEarned = player.collapsed ? 0 : Math.round(tracker.siegeBonusGold);
      const totalGoldEarned =
        baseGold + soldierAttackIncomeEarned + killGoldEarned + siegeBonusGoldEarned;

      player.gold += totalGoldEarned;

      const summary: RoundSettlementSummary = {
        round,
        kills: tracker.npcKills + tracker.enemySoldierKills,
        npcKills: tracker.npcKills,
        enemySoldierKills: tracker.enemySoldierKills,
        wallDamageTaken: Math.round(tracker.wallDamage),
        innerDamageTaken: Math.round(tracker.innerDamage),
        baseGoldEarned: baseGold,
        killGoldEarned,
        npcKillGoldEarned,
        enemySoldierKillGoldEarned,
        soldierAttackIncomeEarned,
        siegeBonusGoldEarned,
        totalGoldEarned,
        manaEarned,
        researchInnerRepairApplied,
        timeoutTriggered: !isMopUp && isTimeout && timeoutDmgTotal > 0,
        timeoutDamageApplied: timeoutDmgTotal,
        mopUpTriggered: isMopUp,
        combatDurationSec,
      };
      player.lastSettlement = summary;
    }

    const blueLost = this.state.players.blue.innerHp <= 0;
    const redLost =
      !this.options.ignoreRedIsland && this.state.players.red.innerHp <= 0;

    if (blueLost && redLost) {
      this.state.phase = 'GAME_OVER';
      this.state.phaseTimeRemaining = 0;
      this.state.winner = 'draw';
      this.state.clearReason = 'INNER_DESTROYED';
      return;
    }
    if (blueLost) {
      this.state.phase = 'GAME_OVER';
      this.state.phaseTimeRemaining = 0;
      this.state.winner = 'red';
      this.state.clearReason = 'INNER_DESTROYED';
      return;
    }
    if (redLost && GAME_CONFIG.combat.npcCombat.endGameOnRedCollapse) {
      this.state.phase = 'GAME_OVER';
      this.state.phaseTimeRemaining = 0;
      this.state.winner = 'blue';
      this.state.clearReason = 'INNER_DESTROYED';
      return;
    }

    this.state.phase = 'SETTLEMENT';
    this.state.phaseDuration = GAME_CONFIG.economy.settlementDurationSec;
    this.state.phaseTimeRemaining = GAME_CONFIG.economy.settlementDurationSec;
  }

  private startNextRound(): void {
    const maxRounds = GAME_CONFIG.combat.npcCombat.maxSurvivalRounds;
    if (this.state.round >= maxRounds) {
      this.state.phase = 'GAME_OVER';
      this.state.phaseTimeRemaining = 0;
      if (this.options.ignoreRedIsland) {
        this.state.winner = 'blue';
        this.state.clearReason = 'SURVIVED_MAX_ROUNDS';
      } else {
        const blueHp = this.state.players.blue.innerHp;
        const redHp = this.state.players.red.innerHp;
        if (Math.abs(blueHp - redHp) < 1e-6) {
          this.state.winner = 'draw';
          this.state.clearReason = 'MAX_ROUNDS_DRAW';
        } else if (blueHp > redHp) {
          this.state.winner = 'blue';
          this.state.clearReason = 'SURVIVED_MAX_ROUNDS';
        } else {
          this.state.winner = 'red';
          this.state.clearReason = 'SURVIVED_MAX_ROUNDS';
        }
      }
      return;
    }

    const nextRound = this.state.round + 1;
    this.state.round = nextRound;
    this.state.phase = 'BUILD';
    this.state.phaseDuration = GAME_CONFIG.economy.buildDurationSec;
    this.state.phaseTimeRemaining = GAME_CONFIG.economy.buildDurationSec;
    this.state.timeOfDay = this.getTimeOfDayForRound(nextRound);
    this.state.nextNpcWave = this.computeNpcWavePreview(nextRound);
    this.activeRoundAttackSpawns = { blue: 0, red: 0 };

    for (const team of ['blue', 'red'] as const) {
      const player = this.state.players[team];
      const wallMax = Math.round(
        GAME_CONFIG.buildings.castle.wallMaxHpPerSide * player.researchMultipliers.wallHpMult
      );
      for (const dir of DIRECTIONS) {
        const wall = player.walls[dir];
        wall.maxHp = wallMax;
        wall.hp = wallMax;
        wall.breached = false;
        wall.towersDisabled = false;
      }
      player.centralTowerLastTarget = null;
      player.towerShotEvents = [];
      player.wallLastHitAt = {};
      player.recentDeaths = [];
      player.units = player.collapsed ? [] : this.spawnDefendersFromBarracks(player);
    }
  }

  public setAutoInstallArcherTowers(team: TeamId, enabled: boolean): void {
    this.state.players[team].autoInstallArcherTowers = enabled;
  }

  public setReinforcePriority(team: TeamId, priority: ReinforcePriority): void {
    this.state.players[team].reinforcePriority = priority;
  }

  public toggleReinforcePriority(team: TeamId): void {
    const player = this.state.players[team];
    player.reinforcePriority =
      player.reinforcePriority === 'NEAREST' ? 'HIGHEST_THREAT' : 'NEAREST';
  }

  public getExpectedRoundIncome(team: TeamId): number {
    const player = this.state.players[team];
    const eco = GAME_CONFIG.economy;
    const base =
      eco.baseRoundIncome +
      (this.state.round - 1) * eco.incomePerRoundScale +
      player.researchMultipliers.baseGoldAdd;
    let attackBonus = 0;
    if (this.options.soldierAttackIncomeMode === 'next_round') {
      const { attackProduction } = this.countPlayerBarracksModes(player);
      attackBonus = Math.min(
        eco.soldierAttackIncome.nextRoundCap,
        Math.round(attackProduction * eco.soldierAttackIncome.perSoldierNextRound)
      );
    } else if (this.options.soldierAttackIncomeMode === 'cumulative') {
      attackBonus = Math.round(player.mercPermanentIncome);
    }
    return Math.round(base + attackBonus);
  }

  public computeDefenderTravelTimeSec(from: Direction, to: Direction): number {
    if (from === to) return 0;
    const order: Direction[] = ['N', 'E', 'S', 'W'];
    const i1 = order.indexOf(from);
    const i2 = order.indexOf(to);
    const stepDiff = Math.abs(i1 - i2);
    const isOpposite = stepDiff === 2;
    const combatCfg = GAME_CONFIG.combat;
    const factor = isOpposite
      ? combatCfg.supportMove.oppositeTimeFactor
      : combatCfg.supportMove.adjacentTimeFactor;
    return Number((this.getApproachTimeSec() * factor).toFixed(2));
  }

  public applyDirectionAttackDamage(
    team: TeamId,
    direction: Direction,
    damage: number
  ): void {
    if (damage <= 0 || this.state.phase === 'GAME_OVER') return;
    const player = this.state.players[team];
    const wall = player.walls[direction];

    let remaining = damage;
    if (!wall.breached && wall.hp > 0) {
      const absorbed = Math.min(wall.hp, remaining);
      wall.hp -= absorbed;
      remaining -= absorbed;
      if (wall.hp <= 0) {
        wall.hp = 0;
        wall.breached = true;
        wall.towersDisabled = true;
      }
    }

    if (remaining > 0) {
      player.innerHp = Math.max(0, player.innerHp - remaining);
      if (player.innerHp <= 0 && this.state.phase !== 'COMBAT') {
        if (team === 'blue') {
          this.state.phase = 'GAME_OVER';
          this.state.phaseTimeRemaining = 0;
          this.state.winner = 'red';
          this.state.clearReason = 'INNER_DESTROYED';
        } else {
          player.collapsed = true;
          if (!this.options.ignoreRedIsland && GAME_CONFIG.combat.npcCombat.endGameOnRedCollapse) {
            this.state.phase = 'GAME_OVER';
            this.state.phaseTimeRemaining = 0;
            this.state.winner = 'blue';
            this.state.clearReason = 'INNER_DESTROYED';
          }
        }
      }
    }
  }
}
