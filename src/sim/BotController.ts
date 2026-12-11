import {
  GameEngine,
  getBarracksProductionForLevel,
  getBarracksUpgradeCostForNextLevel,
  getResearchLabUpgradeCostForNextLevel,
} from './GameEngine';
import { GAME_CONFIG } from './configLoader';
import {
  BarracksColumns,
  DIRECTIONS,
  Direction,
  ResearchTrackId,
  TOWER_SLOTS_META,
  TeamId,
} from './types';

export type BotArchetypeId =
  | 'balanced'
  | 'turtle'
  | 'rush'
  | 'tower_rush'
  | 'econ_boom'
  | 'econ_safe';

export interface BotTurnOverrides {
  attackBarracksRatio?: number;
  burstAttackBarracksRatio?: number;
  researchTrackPriority?: ResearchTrackId[];
}

const COLUMN_CHOICES: readonly BarracksColumns[] = ['left', 'right', 'all'];

function mix32(x: number): number {
  let v = x >>> 0;
  v = Math.imul(v ^ (v >>> 16), 0x85ebca6b) >>> 0;
  v = Math.imul(v ^ (v >>> 13), 0xc2b2ae35) >>> 0;
  return (v ^ (v >>> 16)) >>> 0;
}

function makeSeededRng(seed: number): () => number {
  let s = mix32(seed) || 1;
  return () => {
    s = mix32(s + 0x9e3779b9);
    return s / 4294967296;
  };
}

function chooseTowerSlotOrder(npcDirs: Direction[], preferCorners: boolean): number[] {
  const scored = TOWER_SLOTS_META.map((meta) => {
    const coversNpc = meta.coveredDirections.some((d) => npcDirs.includes(d));
    const cornerScore = preferCorners && meta.isCorner ? 2 : 0;
    const npcScore = coversNpc ? 10 : 0;
    return { index: meta.index, score: npcScore + cornerScore };
  });
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((s) => s.index);
}

/**
 * Executes a bot's build-phase decisions strictly through the public GameEngine tower,
 * barracks, worker, researchLab, research, and visible view APIs (no bot-only cheats).
 */
export function runBotBuildTurn(
  engine: GameEngine,
  team: TeamId,
  archetype: BotArchetypeId,
  rngSeed: number,
  overrides?: BotTurnOverrides
): void {
  const state = engine.getState();
  if (state.phase !== 'BUILD') return;
  const player = state.players[team];
  if (player.collapsed) return;

  const cfg = GAME_CONFIG.bots.archetypes[archetype];
  const rng = makeSeededRng(rngSeed ^ Math.imul(state.round, 0x9e3779b9));
  const npcDirs = state.nextNpcWave.directions;
  const oppTeam: TeamId = team === 'blue' ? 'red' : 'blue';
  const oppView = engine.getVisiblePlayerView(team, oppTeam);

  const towerCost = GAME_CONFIG.buildings.defenseTowers.archer.cost;
  const barracksBuildCost = GAME_CONFIG.buildings.barracks.buildCost;
  const labBuildCost = GAME_CONFIG.buildings.productionBuildings.researchLab.baseCost;
  const maxBarracks = GAME_CONFIG.buildings.castle.courtyardBuildingRules.maxPerType.barracks;
  const maxBarracksLevel = GAME_CONFIG.buildings.barracks.maxLevel;

  const countOwnedTowers = () =>
    player.towerSlots.filter((s) => s.towerType !== null).length;

  const getBarracksSlots = () =>
    player.courtyardSlots.filter((s) => s.buildingType === 'barracks');

  const getResearchLabSlot = () =>
    player.courtyardSlots.find((s) => s.buildingType === 'researchLab');

  const tryBuildOneTower = (): boolean => {
    if (countOwnedTowers() >= cfg.maxTowers || player.gold < towerCost) return false;
    const order = chooseTowerSlotOrder(npcDirs, cfg.preferCornersTouchingNpcDir);
    for (const slotIdx of order) {
      if (player.towerSlots[slotIdx].towerType === null) {
        return engine.buyTower(team, slotIdx, 'archer');
      }
    }
    return false;
  };

  const tryBuildOneBarracks = (): boolean => {
    if (getBarracksSlots().length >= maxBarracks || player.gold < barracksBuildCost) {
      return false;
    }
    for (const slot of player.courtyardSlots) {
      if (slot.buildingType === null) {
        return engine.buildBarracks(team, slot.index);
      }
    }
    return false;
  };

  const tryBuildResearchLab = (): boolean => {
    if (getResearchLabSlot() || player.gold < labBuildCost) return false;
    for (const slot of player.courtyardSlots) {
      if (slot.buildingType === null) {
        return engine.buildCourtyardBuilding(team, slot.index, 'researchLab');
      }
    }
    return false;
  };

  const tryUpgradeResearchLab = (): boolean => {
    const lab = getResearchLabSlot();
    if (!lab || lab.level >= 2) return false;
    const cost = getResearchLabUpgradeCostForNextLevel(lab.level);
    if (!Number.isFinite(cost) || player.gold < cost) return false;
    return engine.upgradeResearchLab(team);
  };

  const tryUpgradeLowestBarracks = (): boolean => {
    const owned = getBarracksSlots()
      .filter((s) => s.level > 0 && s.level < maxBarracksLevel)
      .sort((a, b) => a.level - b.level || a.index - b.index);
    if (owned.length === 0) return false;
    const target = owned[0];
    const cost = getBarracksUpgradeCostForNextLevel(target.level);
    if (player.gold < cost) return false;
    return engine.upgradeBarracks(team, target.index);
  };

  const spendManaOnResearch = () => {
    const lab = getResearchLabSlot();
    if (!lab || lab.level < 1) return;
    const priorities = (overrides?.researchTrackPriority ??
      cfg.researchTrackPriority ??
      []) as ResearchTrackId[];
    if (priorities.length === 0) return;

    // First unlock Lv1 & Lv2 across priority tracks, then Lv3 if lab Lv2 is ready
    let guard = 0;
    while (guard < 24) {
      guard++;
      let bought = false;
      for (const trackId of priorities) {
        const cur = player.researchLevels[trackId] ?? 0;
        const nextLvl = cur + 1;
        if (nextLvl <= 3) {
          if (engine.buyResearch(team, trackId, nextLvl)) {
            bought = true;
            break;
          }
        }
      }
      if (!bought) break;
    }
  };

  // 1. Workers & Research Lab Timing
  const workerTarget = cfg.workerTargetCount ?? 0;
  const workerStartRound = cfg.workerHireStartRound ?? 99;
  const labBuildRound = cfg.researchLabBuildRound ?? 99;
  const labUpgradeRound = cfg.researchLabUpgradeRound ?? 99;

  if (archetype === 'econ_boom') {
    // R1-R4: secure 1 corner tower per round up to 4 corners + 1 worker/round,
    // R5: Lab Lv1 + 1st barracks; R6-R7: stabilize 5-6 towers + 2-3 barracks + workers 5-6;
    // R8+: finish Lab Lv2 + workers 7-8 and snowball Economy III + barracks upgrades.
    const earlyTowerTarget = Math.min(4, state.round);
    while (countOwnedTowers() < earlyTowerTarget && player.gold >= towerCost) {
      if (!tryBuildOneTower()) break;
    }
    if (
      state.round >= labBuildRound &&
      countOwnedTowers() >= 4 &&
      !getResearchLabSlot() &&
      player.gold >= labBuildCost
    ) {
      tryBuildResearchLab();
    }
    if (
      state.round >= 5 &&
      countOwnedTowers() >= 4 &&
      getBarracksSlots().length < 1 &&
      player.gold >= barracksBuildCost
    ) {
      tryBuildOneBarracks();
    }
    if (
      state.round >= 6 &&
      countOwnedTowers() < 5 &&
      player.gold >= towerCost
    ) {
      tryBuildOneTower();
    }
    if (
      state.round >= 6 &&
      getBarracksSlots().length < 2 &&
      player.gold >= barracksBuildCost
    ) {
      tryBuildOneBarracks();
    }
    const maxWorkersThisRound = Math.min(
      workerTarget,
      state.round === 1
        ? 1
        : state.round === 2
          ? 2
          : state.round === 3
            ? 3
            : state.round === 4
              ? 4
              : state.round === 5
                ? 4
                : state.round === 6
                  ? 5
                  : state.round === 7
                    ? 6
                    : state.round === 8
                      ? 7
                      : workerTarget
    );
    let wGuard = 0;
    while (
      wGuard < 8 &&
      state.round >= workerStartRound &&
      player.workers < maxWorkersThisRound &&
      player.gold >= engine.getNextWorkerCost(team)
    ) {
      wGuard++;
      if (!engine.hireWorker(team)) break;
    }
    if (
      state.round >= labUpgradeRound &&
      getResearchLabSlot()?.level === 1 &&
      Object.values(player.researchLevels).reduce((a, b) => a + b, 0) >= 2
    ) {
      tryUpgradeResearchLab();
    }
  } else if (archetype === 'econ_safe') {
    // Fixed R1-R4 opening:
    // R1: 1 tower + 1st worker
    // R2: 1 DEFEND barracks + 2nd worker
    // R3: 2nd tower + 3rd worker
    // R4: 4th worker + Research Lab Lv1 + 5th worker
    // R5+: transition to general balanced defense + Lab Lv2
    if (state.round >= 1 && countOwnedTowers() < 1) {
      tryBuildOneTower();
    }
    if (state.round >= 1 && player.workers < 1 && countOwnedTowers() >= 1) {
      if (player.gold >= engine.getNextWorkerCost(team)) {
        engine.hireWorker(team);
      }
    }
    if (state.round >= 2 && getBarracksSlots().length < 1) {
      tryBuildOneBarracks();
    }
    if (state.round >= 2 && player.workers < 2 && getBarracksSlots().length >= 1) {
      if (player.gold >= engine.getNextWorkerCost(team)) {
        engine.hireWorker(team);
      }
    }
    if (state.round >= 3 && countOwnedTowers() < 2) {
      tryBuildOneTower();
    }
    if (state.round >= 3 && player.workers < 3 && countOwnedTowers() >= 2) {
      if (player.gold >= engine.getNextWorkerCost(team)) {
        engine.hireWorker(team);
      }
    }
    if (state.round >= 4) {
      if (player.workers < 4 && player.gold >= engine.getNextWorkerCost(team)) {
        engine.hireWorker(team);
      }
      if (!getResearchLabSlot() && player.gold >= labBuildCost) {
        tryBuildResearchLab();
      }
      if (player.workers < Math.min(workerTarget, 5) && player.gold >= engine.getNextWorkerCost(team)) {
        engine.hireWorker(team);
      }
    }
    if (
      state.round >= labUpgradeRound &&
      getResearchLabSlot()?.level === 1 &&
      Object.values(player.researchLevels).reduce((a, b) => a + b, 0) >= 2
    ) {
      tryUpgradeResearchLab();
    }
  } else {
    // Standard archetypes: secure early core defense before investing in workers & Research Lab
    const minTowersForWorkers = archetype === 'turtle' ? 5 : archetype === 'balanced' ? 5 : 4;
    const minBarracksForWorkers = archetype === 'balanced' ? 2 : 0;
    const minTowersForLab = archetype === 'turtle' ? 6 : archetype === 'tower_rush' ? 7 : 5;
    const minBarracksForLab = archetype === 'balanced' ? 2 : 0;

    if (archetype === 'balanced') {
      while (countOwnedTowers() < 4 && player.gold >= towerCost) {
        if (!tryBuildOneTower()) break;
      }
      if (countOwnedTowers() >= 4 && getBarracksSlots().length < 1 && player.gold >= barracksBuildCost) {
        tryBuildOneBarracks();
      }
      if (getBarracksSlots().length >= 1 && countOwnedTowers() < 5 && player.gold >= towerCost) {
        tryBuildOneTower();
      }
      if (countOwnedTowers() >= 5 && getBarracksSlots().length < 2 && player.gold >= barracksBuildCost) {
        tryBuildOneBarracks();
      }
    } else {
      while (countOwnedTowers() < minTowersForWorkers && player.gold >= towerCost) {
        if (!tryBuildOneTower()) break;
      }
      while (
        getBarracksSlots().length < minBarracksForWorkers &&
        countOwnedTowers() >= minTowersForWorkers &&
        player.gold >= barracksBuildCost
      ) {
        if (!tryBuildOneBarracks()) break;
      }
    }
    if (
      state.round >= workerStartRound &&
      player.workers < workerTarget &&
      countOwnedTowers() >= minTowersForWorkers &&
      getBarracksSlots().length >= minBarracksForWorkers
    ) {
      if (player.workers < workerTarget && player.gold >= engine.getNextWorkerCost(team)) {
        engine.hireWorker(team);
      }
    }
    if (
      state.round >= labBuildRound &&
      !getResearchLabSlot() &&
      countOwnedTowers() >= minTowersForLab &&
      getBarracksSlots().length >= minBarracksForLab &&
      player.gold >= labBuildCost
    ) {
      tryBuildResearchLab();
    }
    if (
      state.round >= labUpgradeRound &&
      getResearchLabSlot()?.level === 1 &&
      Object.values(player.researchLevels).reduce((a, b) => a + b, 0) >= 2
    ) {
      tryUpgradeResearchLab();
    }
  }

  // 2. Spend available Mana on prioritized Research tracks
  spendManaOnResearch();

  // 3. Towers & Barracks Purchase Loop
  if (archetype === 'econ_boom') {
    const expandRound =
      (cfg as typeof cfg & { barracksExpandRound?: number }).barracksExpandRound ?? 5;
    let guard = 0;
    while (guard < 32) {
      guard++;
      const towers = countOwnedTowers();
      const bSlots = getBarracksSlots();
      const barracksCount = bSlots.length;
      let acted = false;

      if (
        state.round >= expandRound &&
        barracksCount < 2 &&
        player.gold >= barracksBuildCost
      ) {
        acted = tryBuildOneBarracks();
      } else if (
        state.round >= expandRound + 1 &&
        towers < 6 &&
        player.gold >= towerCost
      ) {
        acted = tryBuildOneTower();
      } else if (
        state.round >= expandRound + 1 &&
        barracksCount < 4 &&
        player.gold >= barracksBuildCost
      ) {
        acted = tryBuildOneBarracks();
      } else if (
        state.round >= expandRound + 2 &&
        towers < cfg.maxTowers &&
        player.gold >= towerCost
      ) {
        acted = tryBuildOneTower();
      } else if (
        state.round >= expandRound + 2 &&
        barracksCount < maxBarracks &&
        player.gold >= barracksBuildCost
      ) {
        acted = tryBuildOneBarracks();
      } else if (state.round >= expandRound + 1) {
        const lowest = bSlots
          .filter((s) => s.level < maxBarracksLevel)
          .sort((a, b) => a.level - b.level)[0];
        const upCost = lowest ? getBarracksUpgradeCostForNextLevel(lowest.level) : Infinity;
        if (lowest && upCost <= towerCost && player.gold >= upCost) {
          acted = tryUpgradeLowestBarracks();
        } else if (towers < cfg.maxTowers && player.gold >= towerCost) {
          acted = tryBuildOneTower();
        } else if (lowest && player.gold >= upCost) {
          acted = tryUpgradeLowestBarracks();
        }
      }
      if (!acted) break;
    }
  } else if (archetype === 'econ_safe') {
    // Hold fixed R1-R4 opening; from R5+ transition to general balanced defense & expansion
    if (state.round >= 5) {
      let guard = 0;
      while (guard < 32) {
        guard++;
        const towers = countOwnedTowers();
        const bSlots = getBarracksSlots();
        const barracksCount = bSlots.length;
        let acted = false;
        if (towers < Math.min(cfg.maxTowers, 4)) {
          if (player.gold >= towerCost) acted = tryBuildOneTower();
        } else if (barracksCount < Math.min(maxBarracks, 2)) {
          if (player.gold >= barracksBuildCost) acted = tryBuildOneBarracks();
        } else if (towers < Math.min(cfg.maxTowers, 5)) {
          if (player.gold >= towerCost) acted = tryBuildOneTower();
        } else if (towers < cfg.maxTowers && towers < 4 + barracksCount) {
          if (player.gold >= towerCost) acted = tryBuildOneTower();
        } else if (barracksCount < maxBarracks) {
          if (player.gold >= barracksBuildCost) acted = tryBuildOneBarracks();
        } else {
          const lowestBarracks = bSlots
            .filter((s) => s.level < maxBarracksLevel)
            .sort((a, b) => a.level - b.level)[0];
          const upCost = lowestBarracks
            ? getBarracksUpgradeCostForNextLevel(lowestBarracks.level)
            : Infinity;
          if (lowestBarracks && upCost <= towerCost && player.gold >= upCost) {
            acted = tryUpgradeLowestBarracks();
          } else if (towers < cfg.maxTowers && player.gold >= towerCost) {
            acted = tryBuildOneTower();
          } else if (lowestBarracks && player.gold >= upCost) {
            acted = tryUpgradeLowestBarracks();
          }
        }
        if (!acted) break;
      }
    }
  } else if (cfg.buildTowersBeforeBarracks) {
    // turtle & tower_rush: fill towers up to maxTowers before spending on barracks
    while (countOwnedTowers() < cfg.maxTowers && player.gold >= towerCost) {
      if (!tryBuildOneTower()) break;
    }
    if (countOwnedTowers() >= cfg.maxTowers) {
      while (getBarracksSlots().length < maxBarracks && player.gold >= barracksBuildCost) {
        if (!tryBuildOneBarracks()) break;
      }
      let guard = 0;
      while (guard < 32 && tryUpgradeLowestBarracks()) {
        guard++;
      }
    }
  } else if (cfg.maxTowers === 0) {
    // rush: 0 towers, maximize barracks count then upgrades
    while (getBarracksSlots().length < maxBarracks && player.gold >= barracksBuildCost) {
      if (!tryBuildOneBarracks()) break;
    }
    let guard = 0;
    while (guard < 32 && tryUpgradeLowestBarracks()) {
      guard++;
    }
  } else {
    // balanced: 4T -> 1B -> 5T -> 2B -> alternate
    let guard = 0;
    while (guard < 32) {
      guard++;
      const towers = countOwnedTowers();
      const bSlots = getBarracksSlots();
      const barracksCount = bSlots.length;

      let acted = false;
      if (towers < Math.min(cfg.maxTowers, 4)) {
        if (player.gold >= towerCost) acted = tryBuildOneTower();
      } else if (barracksCount < Math.min(maxBarracks, 1)) {
        if (player.gold >= barracksBuildCost) acted = tryBuildOneBarracks();
      } else if (towers < Math.min(cfg.maxTowers, 5)) {
        if (player.gold >= towerCost) acted = tryBuildOneTower();
      } else if (barracksCount < Math.min(maxBarracks, 2)) {
        if (player.gold >= barracksBuildCost) acted = tryBuildOneBarracks();
      } else if (towers < cfg.maxTowers && towers < 4 + barracksCount) {
        if (player.gold >= towerCost) acted = tryBuildOneTower();
      } else if (barracksCount < maxBarracks) {
        if (player.gold >= barracksBuildCost) acted = tryBuildOneBarracks();
      } else {
        const lowestBarracks = bSlots
          .filter((s) => s.level < maxBarracksLevel)
          .sort((a, b) => a.level - b.level)[0];
        const upCost = lowestBarracks
          ? getBarracksUpgradeCostForNextLevel(lowestBarracks.level)
          : Infinity;
        if (lowestBarracks && upCost <= towerCost && player.gold >= upCost) {
          acted = tryUpgradeLowestBarracks();
        } else if (towers < cfg.maxTowers && player.gold >= towerCost) {
          acted = tryBuildOneTower();
        } else if (lowestBarracks && player.gold >= upCost) {
          acted = tryUpgradeLowestBarracks();
        }
      }
      if (!acted) break;
    }
  }

  // Try spending any mana if lab was just built this round (no-op if mana=0 before R1 settlement)
  spendManaOnResearch();

  // 4. Assign Barracks Orders (DEFEND vs ATTACK, direction, columns)
  const ownedBarracks = getBarracksSlots().sort(
    (a, b) =>
      getBarracksProductionForLevel(b.level) - getBarracksProductionForLevel(a.level) ||
      a.index - b.index
  );
  if (ownedBarracks.length === 0) return;

  const baseRatio = overrides?.attackBarracksRatio ?? cfg.attackBarracksRatio;
  const burstRatio =
    overrides?.burstAttackBarracksRatio ??
    (overrides?.attackBarracksRatio !== undefined
      ? overrides.attackBarracksRatio
      : cfg.burstAttackBarracksRatio);

  let attackBarracksTarget = 0;
  const skipEarlyBoomAttack = archetype === 'econ_boom' && state.round < 8;
  const skipEarlySafeAttack = archetype === 'econ_safe' && state.round <= 4;
  if (baseRatio > 0 && oppView.innerHp > 0 && !skipEarlyBoomAttack && !skipEarlySafeAttack) {
    if (!(cfg.skipRound1Attack && state.round === 1)) {
      const cadence = Math.max(1, cfg.burstCadenceRounds);
      const isBurstRound = cadence > 1 && state.round % cadence === 0;
      const ratio = isBurstRound ? burstRatio : baseRatio;
      attackBarracksTarget = Math.min(
        ownedBarracks.length,
        Math.round(ownedBarracks.length * ratio)
      );
      if (ratio >= 1.0 || isBurstRound) {
        attackBarracksTarget = Math.min(ownedBarracks.length, attackBarracksTarget);
      } else {
        attackBarracksTarget = Math.min(ownedBarracks.length - 1, attackBarracksTarget);
      }
    }
  }

  let minWallHp = Infinity;
  for (const d of DIRECTIONS) {
    minWallHp = Math.min(minWallHp, oppView.lastRoundEndWallHp[d]);
  }
  const lowestDirs = DIRECTIONS.filter(
    (d) => Math.abs(oppView.lastRoundEndWallHp[d] - minWallHp) < 0.5
  );
  const npcPrimaryDir = npcDirs[0] ?? 'N';
  const nonNpcDirs = DIRECTIONS.filter((d) => !npcDirs.includes(d));

  for (let i = 0; i < ownedBarracks.length; i++) {
    const slot = ownedBarracks[i];
    if (i < attackBarracksTarget) {
      const targetDir =
        rng() < cfg.attackLowestWallWeight
          ? lowestDirs[Math.floor(rng() * lowestDirs.length)]
          : DIRECTIONS[Math.floor(rng() * DIRECTIONS.length)];
      const cols = COLUMN_CHOICES[Math.floor(rng() * COLUMN_CHOICES.length)];
      engine.setBarracksOrder(team, slot.index, {
        mode: 'ATTACK',
        direction: targetDir,
        columns: cols,
      });
    } else {
      const defendDir =
        rng() < cfg.defendNpcDirWeight || nonNpcDirs.length === 0
          ? npcPrimaryDir
          : nonNpcDirs[Math.floor(rng() * nonNpcDirs.length)];
      engine.setBarracksOrder(team, slot.index, {
        mode: 'DEFEND',
        direction: defendDir,
        columns: 'all',
      });
    }
  }
}
