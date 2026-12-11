import * as THREE from 'three';
import { WALL_DISTANCE, WallDamageStage, buildIslandDiorama } from '../render/geometry';
import { createPaletteMaterials } from '../render/materials';
import { BotArchetypeId, BotTurnOverrides, runBotBuildTurn } from './BotController';
import {
  GameEngine,
  computeEffectiveMercPermanentIncome,
  computeMitigatedDamage,
  getBarracksProductionForLevel,
  getBarracksUpgradeCostForNextLevel,
} from './GameEngine';
import { GAME_CONFIG } from './configLoader';
import { getCentralTowerDerivedRange, getWallContactPoints } from './pathSampler';
import {
  DIRECTIONS,
  Direction,
  ResearchTrackId,
  SoldierAttackIncomeMode,
  TeamId,
} from './types';

export function verifyCentralTowerCoverage() {
  const derived = getCentralTowerDerivedRange();
  const points = getWallContactPoints();
  const failures: string[] = [];
  let maxCenterDistSeen = 0;
  let maxSwayDistSeen = 0;

  for (const pt of points) {
    maxCenterDistSeen = Math.max(maxCenterDistSeen, pt.centerDistance);
    maxSwayDistSeen = Math.max(maxSwayDistSeen, pt.maxSwayDistance);
    if (pt.centerDistance > derived.rangeM || pt.maxSwayDistance > derived.rangeM) {
      failures.push(
        `${pt.direction} lane=${pt.lane} center=${pt.centerDistance.toFixed(2)}m swayMax=${pt.maxSwayDistance.toFixed(2)}m > range=${derived.rangeM.toFixed(2)}m`
      );
    }
  }

  return {
    passed: failures.length === 0,
    totalPoints: points.length,
    maxCenterDistM: Number(maxCenterDistSeen.toFixed(2)),
    maxSwayDistM: Number(maxSwayDistSeen.toFixed(2)),
    derivedRangeM: derived.rangeM,
    marginM: derived.marginM,
    failures,
  };
}

export function verifyWallLayout() {
  const mats = createPaletteMaterials();
  const stages: WallDamageStage[] = ['intact', 'damaged', 'critical', 'breached'];
  const teams: TeamId[] = ['blue', 'red'];
  const tolerance = 0.6;
  const failures: string[] = [];
  let totalChecks = 0;
  let maxDistError = 0;

  try {
    for (const team of teams) {
      const island = buildIslandDiorama(team, mats);
      for (const stage of stages) {
        for (const dir of DIRECTIONS) {
          for (const st of stages) {
            island.walls[dir].stageGroups[st].visible = st === stage;
          }
        }
        for (const shaken of [false, true]) {
          for (const dir of DIRECTIONS) {
            const w = island.walls[dir];
            if (shaken && stage !== 'breached') {
              w.group.position.set(w.baseLocalPos.x + 0.14, w.baseLocalPos.y, w.baseLocalPos.z);
            } else {
              w.group.position.copy(w.baseLocalPos);
            }
          }
          for (let rotationStep = 0; rotationStep < 4; rotationStep++) {
            island.root.rotation.y = rotationStep * (Math.PI / 2);
            island.root.updateMatrixWorld(true);
            for (const dir of DIRECTIONS) {
              const stageGroup = island.walls[dir].stageGroups[stage];
              const worldBox = new THREE.Box3().setFromObject(stageGroup);
              const worldCenter = new THREE.Vector3();
              const worldSize = new THREE.Vector3();
              worldBox.getCenter(worldCenter);
              worldBox.getSize(worldSize);
              const worldDist = Math.hypot(worldCenter.x, worldCenter.z);
              const distErr = Math.abs(worldDist - WALL_DISTANCE);
              maxDistError = Math.max(maxDistError, distErr);
              const baseTangentialX = dir === 'N' || dir === 'S';
              const worldTangentialX = rotationStep % 2 === 0 ? baseTangentialX : !baseTangentialX;
              const tangentialSpan = worldTangentialX ? worldSize.x : worldSize.z;
              const radialSpan = worldTangentialX ? worldSize.z : worldSize.x;
              totalChecks++;
              if (
                distErr > tolerance ||
                !(tangentialSpan > radialSpan * 3.0 && tangentialSpan >= WALL_DISTANCE * 1.5)
              ) {
                failures.push(
                  `${team} stage=${stage} rot=${rotationStep * 90} dir=${dir} dist=${worldDist.toFixed(2)}`
                );
              }
            }
          }
        }
      }
      island.disposables.forEach((g) => g.dispose());
    }
  } finally {
    mats.dispose();
  }

  return { passed: failures.length === 0, totalChecks, maxDistError, failures };
}

export function verifyEconomyRules() {
  const failures: string[] = [];

  if (computeEffectiveMercPermanentIncome(40) !== 40) failures.push('bracket R=40');
  if (computeEffectiveMercPermanentIncome(60) !== 50) failures.push('bracket R=60');
  if (computeEffectiveMercPermanentIncome(100) !== 65) failures.push('bracket R=100');

  const eng = new GameEngine({
    ignoreRedIsland: false,
    recordVisualEvents: false,
    soldierAttackIncomeMode: 'next_round',
  });
  const st = eng.getState();
  const blue = st.players.blue;

  if (blue.gold !== 150) failures.push('initialGold != 150');
  if (blue.courtyardSlots.length !== 8) failures.push('courtyardSlots.length != 8');
  if (blue.mana !== 0 || blue.workers !== 0) failures.push('mana/workers defaults != 0');

  // Tower build & 100% same-round cancel
  if (!eng.buyTower('blue', 0)) failures.push('buyTower failed');
  if (blue.gold !== 50) failures.push('buyTower gold deduction');
  if (!eng.cancelBuildingAction('blue', 'TOWER_SLOT', 0) || blue.gold !== 150) {
    failures.push('cancelBuildingAction tower refund');
  }

  const bCost = GAME_CONFIG.buildings.barracks.buildCost;
  const upCost = getBarracksUpgradeCostForNextLevel(1);
  // Give enough gold to test build + immediate Lv2 upgrade + LIFO cancel
  blue.gold = bCost + upCost + 50;
  const startGoldForBarracks = blue.gold;

  // Barracks build + upgrade Lv.2 + LIFO cancel
  if (!eng.buildBarracks('blue', 0)) failures.push('buildBarracks failed');
  if (blue.gold !== startGoldForBarracks - bCost) failures.push('buildBarracks gold deduction mismatch');
  if (blue.units.length !== getBarracksProductionForLevel(1)) {
    failures.push('R1 build preview units != Lv1 production');
  }
  if (!eng.upgradeBarracks('blue', 0)) failures.push('upgradeBarracks failed');
  if (blue.gold !== startGoldForBarracks - bCost - upCost || blue.courtyardSlots[0].level !== 2) {
    failures.push('upgradeBarracks gold/level mismatch');
  }
  if (blue.units.length !== getBarracksProductionForLevel(2)) {
    failures.push('R1 upgrade preview units != Lv2 production');
  }
  // LIFO cancel #1 -> reverts upgrade
  if (
    !eng.cancelBuildingAction('blue', 'COURTYARD_SLOT', 0) ||
    blue.gold !== startGoldForBarracks - bCost ||
    blue.courtyardSlots[0].level !== 1
  ) {
    failures.push('LIFO cancel upgrade mismatch');
  }
  // LIFO cancel #2 -> reverts build
  if (
    !eng.cancelBuildingAction('blue', 'COURTYARD_SLOT', 0) ||
    blue.gold !== startGoldForBarracks ||
    blue.courtyardSlots[0].buildingType !== null
  ) {
    failures.push('LIFO cancel build mismatch');
  }
  blue.gold = GAME_CONFIG.economy.initialGold;

  // Rebuild barracks at slot 0 (DEFEND N left) + check public view hiding during BUILD
  if (!eng.buildBarracks('blue', 0)) failures.push('rebuild barracks failed');
  eng.setBarracksOrder('blue', 0, { mode: 'DEFEND', direction: 'N', columns: 'left' });

  const redViewBuild = eng.getVisiblePlayerView('red', 'blue');
  if (
    !redViewBuild.hiddenDuringBuild ||
    redViewBuild.courtyardBuildings.length !== 1 ||
    redViewBuild.courtyardBuildings[0].buildingType !== 'barracks' ||
    redViewBuild.courtyardBuildings[0].level !== 1 ||
    redViewBuild.courtyardBuildings[0].order !== null ||
    redViewBuild.defenderCount !== null ||
    redViewBuild.attackSoldiersSentThisRound !== null
  ) {
    failures.push('getVisiblePlayerView BUILD visibility contract failed');
  }

  // Build researchLab on slot 1 + verify maxPerType(researchLab)=1 prevents 2nd lab
  blue.gold += 300;
  if (!eng.buildCourtyardBuilding('blue', 1, 'researchLab')) failures.push('build researchLab failed');
  if (eng.buildCourtyardBuilding('blue', 2, 'researchLab')) failures.push('2nd researchLab should fail');

  // Add an ATTACK barracks on slot 2 targeting S right, then enter COMBAT
  if (!eng.buildBarracks('blue', 2)) failures.push('build 2nd barracks failed');
  eng.setBarracksOrder('blue', 2, { mode: 'ATTACK', direction: 'S', columns: 'right' });

  eng.skipToNextPhase(); // COMBAT
  if (eng.cancelBuildingAction('blue', 'COURTYARD_SLOT', 0)) {
    failures.push('cancel must fail during COMBAT');
  }
  if (eng.demolishBuilding('blue', 'COURTYARD_SLOT', 0)) {
    failures.push('demolish must fail during COMBAT');
  }

  const redViewCombat = eng.getVisiblePlayerView('red', 'blue');
  const expectedProd = getBarracksProductionForLevel(1);
  if (
    redViewCombat.hiddenDuringBuild ||
    redViewCombat.defenderCount !== expectedProd ||
    redViewCombat.attackSoldiersSentThisRound !== expectedProd ||
    redViewCombat.courtyardBuildings.some((b) => b.buildingType === 'barracks' && b.order === null)
  ) {
    failures.push('getVisiblePlayerView COMBAT reveal failed');
  }

  const red = st.players.red;
  const blueAtkOnRed = red.units.filter((u) => u.isPlayerAttackSoldier && u.ownerTeam === 'blue');
  if (
    blueAtkOnRed.length !== expectedProd ||
    blueAtkOnRed.some((u) => u.direction !== 'S' || (u.lane !== 2 && u.lane !== 3))
  ) {
    failures.push('ATTACK barracks spawn count/dir/lane mismatch');
  }

  // Step through R1 combat into SETTLEMENT -> R2 BUILD
  const fixedDt = GAME_CONFIG.combat.npcCombat.simFixedStepSec;
  let guard = 0;
  while (eng.getState().phase === 'COMBAT' && guard < 3000) {
    eng.step(fixedDt);
    guard++;
  }
  if (eng.getState().phase === 'SETTLEMENT') {
    const r1Settle = blue.lastSettlement;
    const expectedNextRoundGold = Math.min(
      GAME_CONFIG.economy.soldierAttackIncome.nextRoundCap,
      Math.round(expectedProd * GAME_CONFIG.economy.soldierAttackIncome.perSoldierNextRound)
    );
    if (!r1Settle || r1Settle.soldierAttackIncomeEarned !== expectedNextRoundGold) {
      failures.push('next_round soldierAttackIncome mismatch in R1 settlement');
    }
    eng.skipToNextPhase(); // R2 BUILD
  }

  if (eng.getState().round === 2 && eng.getState().phase === 'BUILD') {
    const beforeGold = blue.gold;
    const invested = blue.courtyardSlots[0].investedGold;
    const expectedRefund = Math.round(invested * 0.25);
    if (!eng.demolishBuilding('blue', 'COURTYARD_SLOT', 0)) {
      failures.push('R2 demolish prior-round barracks failed');
    }
    if (blue.gold !== beforeGold + expectedRefund || blue.courtyardSlots[0].buildingType !== null) {
      failures.push('R2 demolish 25% refund mismatch');
    }
    if (!eng.buildBarracks('blue', 0)) {
      failures.push('rebuild in demolished slot in same round failed');
    }
    // Same-round demolish on newly built slot should fail (must use cancel instead)
    if (eng.demolishBuilding('blue', 'COURTYARD_SLOT', 0)) {
      failures.push('demolish on same-round built slot should fail');
    }
  }

  // Verify 'none' and 'cumulative' soldierAttackIncome modes
  for (const mode of ['none', 'cumulative'] as const) {
    const e2 = new GameEngine({
      ignoreRedIsland: false,
      disableNpcWaves: true,
      recordVisualEvents: false,
      soldierAttackIncomeMode: mode,
    });
    e2.buildBarracks('blue', 0);
    e2.setBarracksOrder('blue', 0, { mode: 'ATTACK', direction: 'N', columns: 'all' });
    e2.skipToNextPhase();
    let g = 0;
    while (e2.getState().phase === 'COMBAT' && g < 3000) {
      e2.step(fixedDt);
      g++;
    }
    const settle = e2.getState().players.blue.lastSettlement;
    if (!settle) {
      failures.push(`${mode} settlement missing`);
    } else if (mode === 'none' && settle.soldierAttackIncomeEarned !== 0) {
      failures.push('none mode should grant 0 soldierAttackIncome');
    } else if (mode === 'cumulative') {
      const expRaw = expectedProd * GAME_CONFIG.economy.soldierAttackIncome.perSoldierCumulative;
      if (Math.abs(e2.getState().players.blue.mercRawPermanentIncome - expRaw) > 1e-6) {
        failures.push('cumulative mode raw permanent income mismatch');
      }
    }
  }

  // Stage 4 hero shared hook compatibility
  const prevRaw = blue.mercRawPermanentIncome;
  eng.grantDispatchIncome('blue', 150);
  if (Math.abs(blue.mercRawPermanentIncome - (prevRaw + 15)) > 1e-6) {
    failures.push('grantDispatchIncome(150) mismatch');
  }

  // 3-A″: Workers, saturation, Research Lab Lv1/Lv2, buyResearch, unlockHero, Public View
  const e3 = new GameEngine({
    ignoreRedIsland: false,
    disableNpcWaves: true,
    recordVisualEvents: false,
  });
  const b3 = e3.getState().players.blue;
  b3.gold = 2000;
  // Hire 5 workers: costs 40, 50, 60, 70, 80 (total 300)
  for (let w = 0; w < 5; w++) {
    const expCost = 40 + 10 * w;
    if (e3.getNextWorkerCost('blue') !== expCost) {
      failures.push(`worker ${w + 1} cost mismatch`);
    }
    if (!e3.hireWorker('blue')) failures.push(`hireWorker ${w + 1} failed`);
  }
  if (b3.workers !== 5 || b3.gold !== 1700) {
    failures.push('5 workers hire gold/count mismatch');
  }
  const baseMana = GAME_CONFIG.economy.workers.baseManaPerWorker;
  const expected5Mana = Number(((4 + 0.5) * baseMana).toFixed(2));
  if (Math.abs(e3.computeWorkerManaPerRound(b3) - expected5Mana) > 1e-6) {
    failures.push('5th worker 50% saturation formula mismatch');
  }

  // Research fails before Lab built
  if (e3.buyResearch('blue', 'troop', 1)) {
    failures.push('buyResearch must fail without researchLab');
  }
  if (!e3.buildCourtyardBuilding('blue', 0, 'researchLab')) {
    failures.push('build researchLab failed in e3');
  }
  if (e3.unlockHero('blue', 'swordsman')) {
    failures.push('swordsman already unlocked at start');
  }
  if (e3.unlockHero('blue', 'mage')) {
    failures.push('unlockHero mage must fail with 0 mana');
  }

  // Same-round R1 settlement must immediately grant mana from hired workers
  e3.skipToNextPhase(); // COMBAT
  let g3 = 0;
  while (e3.getState().phase === 'COMBAT' && g3 < 3000) {
    e3.step(fixedDt);
    g3++;
  }
  if (Math.abs(b3.mana - expected5Mana) > 1e-6) {
    failures.push('R1 settlement worker mana mismatch');
  }
  e3.skipToNextPhase(); // R2 BUILD

  // Public view must expose opponent workers, lab level, and research levels even in BUILD
  const redView3 = e3.getVisiblePlayerView('red', 'blue');
  if (
    redView3.workers !== 5 ||
    redView3.researchLabLevel !== 1 ||
    redView3.researchLevels.troop !== 0
  ) {
    failures.push('PublicPlayerView missing workers/lab/research');
  }

  // Inactive tracks & prerequisite checks & Tier 3 lab Lv2 lock
  b3.mana = 200;
  if (e3.buyResearch('blue', 'hero', 1)) failures.push('inactive hero track should fail');
  if (e3.buyResearch('blue', 'mobility', 1)) failures.push('inactive mobility track should fail');
  if (e3.buyResearch('blue', 'troop', 2)) failures.push('skipping Lv1 troop must fail');
  if (!e3.buyResearch('blue', 'troop', 1)) failures.push('troop Lv1 failed');
  if (!e3.buyResearch('blue', 'troop', 2)) failures.push('troop Lv2 failed');
  if (e3.buyResearch('blue', 'troop', 3)) failures.push('troop Lv3 must require Lab Lv2');
  if (!e3.upgradeResearchLab('blue')) failures.push('upgradeResearchLab Lv2 failed');
  if (!e3.buyResearch('blue', 'troop', 3)) failures.push('troop Lv3 failed after Lab Lv2');
  if (!e3.buyResearch('blue', 'castle', 1)) failures.push('castle Lv1 failed');
  if (!e3.buyResearch('blue', 'castle', 2)) failures.push('castle Lv2 failed');
  if (!e3.buyResearch('blue', 'castle', 3)) failures.push('castle Lv3 failed');
  if (b3.innerMaxHp !== GAME_CONFIG.buildings.castle.innerMaxHp + 100) {
    failures.push('castle Lv3 innerMaxHp +100 mismatch');
  }
  if (!e3.unlockHero('blue', 'mage') || !b3.unlockedHeroes.mage) {
    failures.push('unlockHero mage failed');
  }

  // 3-A‴: Verify mopUp early termination & Math.max(dps * remainingSec, timeoutDmg)
  const eMop = new GameEngine({
    ignoreRedIsland: true,
    disableNpcWaves: true,
    recordVisualEvents: false,
  });
  eMop.skipToNextPhase(); // enter COMBAT with 0 NPC units
  // Pause early exit by injecting 1 stranded enemy well outside central tower derived range (~31m)
  const bMop = eMop.getState().players.blue;
  bMop.units.push({
    id: 999991,
    team: 'enemy',
    kind: 'infantry',
    direction: 'N',
    lane: 0,
    x: 0,
    z: -32,
    yaw: 0,
    hp: 100,
    maxHp: 100,
    attack: 10,
    defense: 0,
    attackIntervalSec: 1.0,
    speedMps: 0,
    distAlongCurve: 0,
    swayPhase: 0,
    state: 'APPROACHING',
    attackCooldownSec: 0,
    engagedTargetId: null,
    spawnDelaySec: 0,
    spawned: true,
    isPlayerAttackSoldier: false,
  });
  let gMop = 0;
  while (eMop.getState().phase === 'COMBAT' && gMop < 2000) {
    eMop.step(fixedDt);
    gMop++;
  }
  const mopSettle = bMop.lastSettlement;
  if (!mopSettle) {
    failures.push('mopUp settlement missing');
  } else {
    const expRem = Math.max(0, GAME_CONFIG.combat.maxBattleSec - mopSettle.combatDurationSec);
    const expDmg = Math.max(Math.round(10 * expRem), Math.round(100 * GAME_CONFIG.economy.timeoutHpToCastleDamageRatio));
    if (!mopSettle.mopUpTriggered || mopSettle.timeoutTriggered) {
      failures.push(
        `mopUp flag mismatch: mopUp=${mopSettle.mopUpTriggered} timeout=${mopSettle.timeoutTriggered} dur=${mopSettle.combatDurationSec}`
      );
    } else if (Math.abs(mopSettle.wallDamageTaken - expDmg) > 2) {
      failures.push(`mopUp damage mismatch: got=${mopSettle.wallDamageTaken} exp=${expDmg}`);
    }
  }

  return { passed: failures.length === 0, failures };
}

export interface SoloNpcSummary {
  label: string;
  archetype: BotArchetypeId | 'none';
  mode: SoldierAttackIncomeMode;
  approachTimeSec: number;
  avgFinalRound: number;
  avgSurvivedRounds: number;
  minRound: number;
  maxRound: number;
  avgInnerHpEnd: number;
}

export function runSoloNpcBot(
  archetype: BotArchetypeId | 'none',
  seeds = 20,
  opts?: {
    soldierAttackIncomeMode?: SoldierAttackIncomeMode;
    approachTimeSecOverride?: number;
  }
): SoloNpcSummary {
  const fixedDt = GAME_CONFIG.combat.npcCombat.simFixedStepSec;
  const mode =
    opts?.soldierAttackIncomeMode ??
    (GAME_CONFIG.economy.soldierAttackIncome.mode as SoldierAttackIncomeMode);
  const approachTimeSec = opts?.approachTimeSecOverride ?? GAME_CONFIG.combat.approachTimeSec;
  let sumFinal = 0;
  let sumSurv = 0;
  let sumInner = 0;
  let minR = Infinity;
  let maxR = -Infinity;

  for (let s = 1; s <= seeds; s++) {
    const engine = new GameEngine({
      ignoreRedIsland: true,
      waveDirectionMode: 'clockwise',
      waveSeed: s,
      recordVisualEvents: false,
      soldierAttackIncomeMode: mode,
      approachTimeSecOverride: approachTimeSec,
    });

    while (engine.getState().phase !== 'GAME_OVER') {
      if (engine.getState().phase === 'BUILD') {
        if (archetype !== 'none') {
          runBotBuildTurn(engine, 'blue', archetype, s * 1009);
        }
        engine.skipToNextPhase();
      }
      while (engine.getState().phase === 'COMBAT') {
        engine.step(fixedDt);
      }
      if (engine.getState().phase === 'SETTLEMENT') {
        engine.skipToNextPhase();
      }
    }

    const st = engine.getState();
    const survived = st.winner === 'red' ? Math.max(0, st.round - 1) : st.round;
    sumFinal += st.round;
    sumSurv += survived;
    sumInner += st.players.blue.innerHp;
    minR = Math.min(minR, st.round);
    maxR = Math.max(maxR, st.round);
  }

  return {
    label: archetype === 'none' ? '무방어 (시나리오 A)' : `${archetype} (NPC 단독)`,
    archetype,
    mode,
    approachTimeSec,
    avgFinalRound: Number((sumFinal / seeds).toFixed(2)),
    avgSurvivedRounds: Number((sumSurv / seeds).toFixed(2)),
    minRound: minR,
    maxRound: maxR,
    avgInnerHpEnd: Number((sumInner / seeds).toFixed(1)),
  };
}

export interface MatchupSummary {
  matchup: string;
  mode: SoldierAttackIncomeMode;
  approachTimeSec: number;
  games: number;
  blueType: BotArchetypeId;
  redType: BotArchetypeId;
  blueWinPct: number;
  redWinPct: number;
  drawPct: number;
  avgEndRound: number;
  medianEndRound: number;
  p90EndRound: number;
  maxRoundCapHitPct: number;
  timeoutPct: number;
  mopUpPct: number;
  avgCombatDurationSec: number;
  blueAvgAttackBarracksPct: number;
  redAvgAttackBarracksPct: number;
  blueAvgWorkersEnd: number;
  redAvgWorkersEnd: number;
  blueAvgResearchesEnd: number;
  redAvgResearchesEnd: number;
  blueAvgManaEarned: number;
  redAvgManaEarned: number;
  blueSpendPct: { tower: number; barracks: number; workers: number; other: number };
  redSpendPct: { tower: number; barracks: number; workers: number; other: number };
  blueAttackReachPct: number;
  redAttackReachPct: number;
}

function percentile(sorted: number[], q: number): number {
  if (sorted.length === 0) return 0;
  const idx = (sorted.length - 1) * q;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const frac = idx - lo;
  return Number((sorted[lo] * (1 - frac) + sorted[hi] * frac).toFixed(2));
}

export function runBotMatchup(
  blueType: BotArchetypeId,
  redType: BotArchetypeId,
  games: number,
  opts?: {
    soldierAttackIncomeMode?: SoldierAttackIncomeMode;
    approachTimeSecOverride?: number;
    blueOverrides?: BotTurnOverrides;
    redOverrides?: BotTurnOverrides;
  }
): MatchupSummary {
  const fixedDt = GAME_CONFIG.combat.npcCombat.simFixedStepSec;
  const maxSurvivalRounds = GAME_CONFIG.combat.npcCombat.maxSurvivalRounds;
  const mode =
    opts?.soldierAttackIncomeMode ??
    (GAME_CONFIG.economy.soldierAttackIncome.mode as SoldierAttackIncomeMode);
  const approachTimeSec = opts?.approachTimeSecOverride ?? GAME_CONFIG.combat.approachTimeSec;

  let blueWins = 0;
  let redWins = 0;
  let draws = 0;
  let maxRoundCapHits = 0;
  const endRounds: number[] = [];

  let completedRoundsTotal = 0;
  let timeoutRoundsTotal = 0;
  let mopUpRoundsTotal = 0;
  let combatDurationSum = 0;

  const blueSpend = { tower: 0, barracks: 0, workers: 0, other: 0 };
  const redSpend = { tower: 0, barracks: 0, workers: 0, other: 0 };
  let blueSent = 0;
  let blueReach = 0;
  let redSent = 0;
  let redReach = 0;
  let blueAtkBarFracSum = 0;
  let blueAtkBarRounds = 0;
  let redAtkBarFracSum = 0;
  let redAtkBarRounds = 0;
  let blueWorkersSum = 0;
  let redWorkersSum = 0;
  let blueResSum = 0;
  let redResSum = 0;
  let blueManaSum = 0;
  let redManaSum = 0;

  for (let g = 1; g <= games; g++) {
    const isMirror = blueType === redType && !opts?.blueOverrides && !opts?.redOverrides;
    const pairIdx = Math.floor((g - 1) / 2) + 1;
    const waveSeed = isMirror ? pairIdx : g;
    const engine = new GameEngine({
      ignoreRedIsland: false,
      waveDirectionMode: 'clockwise',
      waveSeed,
      recordVisualEvents: false,
      soldierAttackIncomeMode: mode,
      approachTimeSecOverride: approachTimeSec,
    });

    let gameBlueMana = 0;
    let gameRedMana = 0;

    while (engine.getState().phase !== 'GAME_OVER') {
      if (engine.getState().phase === 'BUILD') {
        const baseIdx = isMirror ? pairIdx : g;
        const seedA = (Math.imul(baseIdx, 2654435761) + 1013904223) >>> 0;
        const seedB = (Math.imul(baseIdx, 2246822519) + 3266489917) >>> 0;
        const blueSeed = g % 2 === 0 ? seedA : seedB;
        const redSeed = g % 2 === 0 ? seedB : seedA;
        runBotBuildTurn(engine, 'blue', blueType, blueSeed, opts?.blueOverrides);
        runBotBuildTurn(engine, 'red', redType, redSeed, opts?.redOverrides);
        engine.skipToNextPhase();
      }
      while (engine.getState().phase === 'COMBAT') {
        engine.step(fixedDt);
      }
      if (engine.getState().phase === 'SETTLEMENT') {
        const s = engine.getState();
        completedRoundsTotal += 1;
        gameBlueMana += s.players.blue.lastSettlement?.manaEarned ?? 0;
        gameRedMana += s.players.red.lastSettlement?.manaEarned ?? 0;
        combatDurationSum += s.players.blue.lastSettlement?.combatDurationSec ?? 0;
        if (
          s.players.blue.lastSettlement?.timeoutTriggered ||
          s.players.red.lastSettlement?.timeoutTriggered
        ) {
          timeoutRoundsTotal += 1;
        }
        if (
          s.players.blue.lastSettlement?.mopUpTriggered ||
          s.players.red.lastSettlement?.mopUpTriggered
        ) {
          mopUpRoundsTotal += 1;
        }
        engine.skipToNextPhase();
      }
    }

    const st = engine.getState();
    endRounds.push(st.round);
    if (st.round >= maxSurvivalRounds || st.clearReason === 'SURVIVED_MAX_ROUNDS' || st.clearReason === 'MAX_ROUNDS_DRAW') {
      maxRoundCapHits += 1;
    }
    if (st.winner === 'blue') blueWins++;
    else if (st.winner === 'red') redWins++;
    else draws++;

    const bTrk = st.players.blue.buildTracking;
    const rTrk = st.players.red.buildTracking;
    blueSpend.tower += bTrk.spendTotals.tower;
    blueSpend.barracks += bTrk.spendTotals.barracks;
    blueSpend.workers += bTrk.spendTotals.workers;
    blueSpend.other += bTrk.spendTotals.other;
    redSpend.tower += rTrk.spendTotals.tower;
    redSpend.barracks += rTrk.spendTotals.barracks;
    redSpend.workers += rTrk.spendTotals.workers;
    redSpend.other += rTrk.spendTotals.other;

    blueSent += bTrk.attackSoldiersSentTotal;
    blueReach += bTrk.attackSoldiersReachedWallTotal;
    redSent += rTrk.attackSoldiersSentTotal;
    redReach += rTrk.attackSoldiersReachedWallTotal;

    blueAtkBarFracSum += bTrk.attackBarracksFractionSum;
    blueAtkBarRounds += bTrk.attackBarracksRounds;
    redAtkBarFracSum += rTrk.attackBarracksFractionSum;
    redAtkBarRounds += rTrk.attackBarracksRounds;

    blueWorkersSum += st.players.blue.workers;
    redWorkersSum += st.players.red.workers;
    blueResSum += engine.getPurchasedResearchCount('blue');
    redResSum += engine.getPurchasedResearchCount('red');
    blueManaSum += gameBlueMana;
    redManaSum += gameRedMana;
  }

  const pct = (part: number, total: number) =>
    total > 0 ? Number(((part / total) * 100).toFixed(1)) : 0;

  const sortedRounds = [...endRounds].sort((a, b) => a - b);
  const sumEndRound = endRounds.reduce((a, b) => a + b, 0);
  const bTotal = blueSpend.tower + blueSpend.barracks + blueSpend.workers + blueSpend.other;
  const rTotal = redSpend.tower + redSpend.barracks + redSpend.workers + redSpend.other;

  return {
    matchup: `${blueType} vs ${redType}`,
    mode,
    approachTimeSec,
    games,
    blueType,
    redType,
    blueWinPct: pct(blueWins, games),
    redWinPct: pct(redWins, games),
    drawPct: pct(draws, games),
    avgEndRound: Number((sumEndRound / games).toFixed(2)),
    medianEndRound: percentile(sortedRounds, 0.5),
    p90EndRound: percentile(sortedRounds, 0.9),
    maxRoundCapHitPct: pct(maxRoundCapHits, games),
    timeoutPct: pct(timeoutRoundsTotal, completedRoundsTotal),
    mopUpPct: pct(mopUpRoundsTotal, completedRoundsTotal),
    avgCombatDurationSec:
      completedRoundsTotal > 0 ? Number((combatDurationSum / completedRoundsTotal).toFixed(2)) : 0,
    blueAvgAttackBarracksPct: pct(blueAtkBarFracSum, blueAtkBarRounds),
    redAvgAttackBarracksPct: pct(redAtkBarFracSum, redAtkBarRounds),
    blueAvgWorkersEnd: Number((blueWorkersSum / games).toFixed(2)),
    redAvgWorkersEnd: Number((redWorkersSum / games).toFixed(2)),
    blueAvgResearchesEnd: Number((blueResSum / games).toFixed(2)),
    redAvgResearchesEnd: Number((redResSum / games).toFixed(2)),
    blueAvgManaEarned: Number((blueManaSum / games).toFixed(2)),
    redAvgManaEarned: Number((redManaSum / games).toFixed(2)),
    blueSpendPct: {
      tower: pct(blueSpend.tower, bTotal),
      barracks: pct(blueSpend.barracks, bTotal),
      workers: pct(blueSpend.workers, bTotal),
      other: pct(blueSpend.other, bTotal),
    },
    redSpendPct: {
      tower: pct(redSpend.tower, rTotal),
      barracks: pct(redSpend.barracks, rTotal),
      workers: pct(redSpend.workers, rTotal),
      other: pct(redSpend.other, rTotal),
    },
    blueAttackReachPct: pct(blueReach, blueSent),
    redAttackReachPct: pct(redReach, redSent),
  };
}

export function runManaAndSnowballProfile(
  seeds = 20,
  opts?: {
    soldierAttackIncomeMode?: SoldierAttackIncomeMode;
    approachTimeSecOverride?: number;
  }
) {
  const fixedDt = GAME_CONFIG.combat.npcCombat.simFixedStepSec;
  const mode =
    opts?.soldierAttackIncomeMode ??
    (GAME_CONFIG.economy.soldierAttackIncome.mode as SoldierAttackIncomeMode);
  const approachTimeSec = opts?.approachTimeSecOverride ?? GAME_CONFIG.combat.approachTimeSec;
  const checkpoints = [5, 10, 15, 20];

  const profileArchetypes: BotArchetypeId[] = ['turtle', 'balanced', 'tower_rush', 'econ_boom'];
  const curveStats: Record<
    string,
    Record<number, { n: number; cumMana: number; resCount: number; workers: number }>
  > = {};
  for (const arch of profileArchetypes) {
    curveStats[arch] = {};
    for (const r of checkpoints) {
      curveStats[arch][r] = { n: 0, cumMana: 0, resCount: 0, workers: 0 };
    }
  }

  // Solo survival up to R20 (against NPC) for clean mana & research progression curve
  for (const arch of profileArchetypes) {
    for (let s = 1; s <= seeds; s++) {
      const engine = new GameEngine({
        ignoreRedIsland: true,
        waveDirectionMode: 'clockwise',
        waveSeed: s,
        recordVisualEvents: false,
        soldierAttackIncomeMode: mode,
        approachTimeSecOverride: approachTimeSec,
      });
      let cumMana = 0;
      while (engine.getState().phase !== 'GAME_OVER' && engine.getState().round <= 20) {
        if (engine.getState().phase === 'BUILD') {
          runBotBuildTurn(engine, 'blue', arch, s * 1009);
          engine.skipToNextPhase();
        }
        while (engine.getState().phase === 'COMBAT') {
          engine.step(fixedDt);
        }
        if (engine.getState().phase === 'SETTLEMENT') {
          const st = engine.getState();
          cumMana += st.players.blue.lastSettlement?.manaEarned ?? 0;
          if (checkpoints.includes(st.round)) {
            const slot = curveStats[arch][st.round];
            slot.n += 1;
            slot.cumMana += cumMana;
            slot.resCount += engine.getPurchasedResearchCount('blue');
            slot.workers += st.players.blue.workers;
          }
          engine.skipToNextPhase();
        }
      }
    }
  }

  // Snowball check: econ_boom vs balanced round-by-round barracks level sum & unit production (R1..R20)
  const snowballByRound: Record<
    number,
    { n: number; ebLevelSum: number; balLevelSum: number; ebProd: number; balProd: number }
  > = {};
  for (let r = 1; r <= 20; r++) {
    snowballByRound[r] = { n: 0, ebLevelSum: 0, balLevelSum: 0, ebProd: 0, balProd: 0 };
  }
  for (let s = 1; s <= seeds; s++) {
    const engine = new GameEngine({
      ignoreRedIsland: false,
      waveDirectionMode: 'clockwise',
      waveSeed: s,
      recordVisualEvents: false,
      soldierAttackIncomeMode: mode,
      approachTimeSecOverride: approachTimeSec,
    });
    while (engine.getState().phase !== 'GAME_OVER' && engine.getState().round <= 20) {
      if (engine.getState().phase === 'BUILD') {
        const st = engine.getState();
        runBotBuildTurn(engine, 'blue', 'econ_boom', s * 2027);
        runBotBuildTurn(engine, 'red', 'balanced', s * 3037);
        const ebBar = st.players.blue.courtyardSlots.filter((c) => c.buildingType === 'barracks');
        const balBar = st.players.red.courtyardSlots.filter((c) => c.buildingType === 'barracks');
        const entry = snowballByRound[st.round];
        entry.n += 1;
        entry.ebLevelSum += ebBar.reduce((sum, c) => sum + c.level, 0);
        entry.balLevelSum += balBar.reduce((sum, c) => sum + c.level, 0);
        entry.ebProd += ebBar.reduce((sum, c) => sum + getBarracksProductionForLevel(c.level), 0);
        entry.balProd += balBar.reduce((sum, c) => sum + getBarracksProductionForLevel(c.level), 0);
        engine.skipToNextPhase();
      }
      while (engine.getState().phase === 'COMBAT') {
        engine.step(fixedDt);
      }
      if (engine.getState().phase === 'SETTLEMENT') {
        engine.skipToNextPhase();
      }
    }
  }

  return {
    manaAndResearchCurve: Object.fromEntries(
      profileArchetypes.map((arch) => [
        arch,
        Object.fromEntries(
          checkpoints.map((r) => {
            const d = curveStats[arch][r];
            return [
              `R${r}`,
              {
                samples: d.n,
                avgCumMana: d.n > 0 ? Number((d.cumMana / d.n).toFixed(1)) : 0,
                avgResearches: d.n > 0 ? Number((d.resCount / d.n).toFixed(2)) : 0,
                avgWorkers: d.n > 0 ? Number((d.workers / d.n).toFixed(2)) : 0,
              },
            ];
          })
        ),
      ])
    ),
    snowballComparison: Object.entries(snowballByRound)
      .filter(([, v]) => v.n > 0)
      .map(([r, v]) => ({
        round: Number(r),
        samples: v.n,
        econBoomBarracksLevelSum: Number((v.ebLevelSum / v.n).toFixed(2)),
        balancedBarracksLevelSum: Number((v.balLevelSum / v.n).toFixed(2)),
        econBoomProd: Number((v.ebProd / v.n).toFixed(2)),
        balancedProd: Number((v.balProd / v.n).toFixed(2)),
      })),
  };
}

export function getCombatStatsSummary() {
  const soldier = GAME_CONFIG.units.basicUnits.infantry;
  const npc = GAME_CONFIG.units.basicUnits.npcInfantry ?? soldier;
  const archer = GAME_CONFIG.buildings.defenseTowers.archer;
  const central = GAME_CONFIG.buildings.centralTower;

  const archerEffDmg = computeMitigatedDamage(archer.damage, soldier.defense);
  const shotsToKill = Math.ceil(soldier.hp / archerEffDmg);
  const archerDpsVsSoldierDps = Number(
    ((archer.damage / archer.attackIntervalSec) / (soldier.attack / soldier.attackIntervalSec)).toFixed(2)
  );
  const centralRatioToSoldier = Number((central.damage / soldier.attack).toFixed(2));

  return {
    soldierHp: soldier.hp,
    soldierAtk: soldier.attack,
    soldierDef: soldier.defense,
    npcHp: npc.hp,
    npcAtk: npc.attack,
    archerAtk: archer.damage,
    archerCost: archer.cost,
    centralAtk: central.damage,
    wallMaxHp: GAME_CONFIG.buildings.castle.wallMaxHpPerSide,
    barracksBuildCost: GAME_CONFIG.buildings.barracks.buildCost,
    barracksUpgradeCosts: GAME_CONFIG.buildings.barracks.upgradeCosts,
    barracksProd: GAME_CONFIG.buildings.barracks.productionByLevel,
    archerEffDmgOnSoldier: Number(archerEffDmg.toFixed(2)),
    archerShotsToKillSoldier: shotsToKill,
    archerDpsVsSoldierDps,
    centralRatioToSoldier,
  };
}

const MATCHUP_ALIAS: Record<string, [BotArchetypeId, BotArchetypeId]> = {
  BB: ['balanced', 'balanced'],
  BT: ['balanced', 'turtle'],
  BR: ['balanced', 'rush'],
  TR: ['turtle', 'rush'],
  TRB: ['tower_rush', 'balanced'],
  TT: ['turtle', 'turtle'],
  EB: ['econ_boom', 'balanced'],
  RE: ['rush', 'econ_boom'],
  ES: ['econ_safe', 'balanced'],
  RES: ['rush', 'econ_safe'],
};

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.includes('headlessVerify');

if (isCli) {
  const args = process.argv.slice(2);
  const getArg = (name: string) => {
    const found = args.find((a) => a.startsWith(`--${name}=`));
    return found ? found.split('=')[1] : undefined;
  };

  const mode = (getArg('mode') as SoldierAttackIncomeMode | undefined) ?? 'next_round';
  const approachTime = Number(getArg('approach') ?? GAME_CONFIG.combat.approachTimeSec);
  const games = Number(getArg('games') ?? 100);
  const soloSeeds = Number(getArg('soloSeeds') ?? 20);
  const skipSolo = args.includes('--no-solo');
  const skipVerify = args.includes('--no-verify');
  const runManaCurve = args.includes('--manaCurve');
  const runSweep = args.includes('--sweep');
  const runResearchSweep = args.includes('--sweepResearch');
  const sweepTracksArg = getArg('tracks');
  const matchupKeys = (getArg('matchups') ?? 'BB,BT,BR,TR,TRB,EB,RE,ES,RES,TT')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && MATCHUP_ALIAS[s]);

  let wallLayout: ReturnType<typeof verifyWallLayout> | undefined;
  let centralTowerCoverage: ReturnType<typeof verifyCentralTowerCoverage> | undefined;
  let economyRules: ReturnType<typeof verifyEconomyRules> | undefined;

  if (!skipVerify) {
    wallLayout = verifyWallLayout();
    if (!wallLayout.passed) {
      console.error('WALL LAYOUT REGRESSION FAILED:', wallLayout.failures);
      process.exit(1);
    }
    centralTowerCoverage = verifyCentralTowerCoverage();
    if (!centralTowerCoverage.passed) {
      console.error('CENTRAL TOWER COVERAGE FAILED:', centralTowerCoverage.failures);
      process.exit(1);
    }
    economyRules = verifyEconomyRules();
    if (!economyRules.passed) {
      console.error('ECONOMY RULES VERIFY FAILED:', economyRules.failures);
      process.exit(1);
    }
  }

  const soloNpc = skipSolo
    ? []
    : [
        runSoloNpcBot('none', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
        runSoloNpcBot('rush', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
        runSoloNpcBot('balanced', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
        runSoloNpcBot('turtle', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
        runSoloNpcBot('tower_rush', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
        runSoloNpcBot('econ_boom', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
        runSoloNpcBot('econ_safe', soloSeeds, { soldierAttackIncomeMode: mode, approachTimeSecOverride: approachTime }),
      ];

  const botMatchups =
    runSweep || runResearchSweep
      ? []
      : matchupKeys.map((k) => {
          const [b, r] = MATCHUP_ALIAS[k];
          return runBotMatchup(b, r, games, {
            soldierAttackIncomeMode: mode,
            approachTimeSecOverride: approachTime,
          });
        });

  const attackRatioSweep = runSweep
    ? [0, 0.2, 0.4, 0.6, 0.8, 1.0].map((ratio) => ({
        sweepRatio: ratio,
        ...runBotMatchup('balanced', 'balanced', games, {
          soldierAttackIncomeMode: mode,
          approachTimeSecOverride: approachTime,
          blueOverrides: {
            attackBarracksRatio: ratio,
            burstAttackBarracksRatio: ratio,
          },
        }),
      }))
    : undefined;

  const baseOrder: ResearchTrackId[] = ['tower', 'troop', 'castle', 'economy'];
  const requestedTracks: ResearchTrackId[] = sweepTracksArg
    ? (sweepTracksArg
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is ResearchTrackId =>
          ['troop', 'tower', 'castle', 'economy'].includes(s)
        ) as ResearchTrackId[])
    : ['troop', 'tower', 'castle', 'economy'];

  const researchPrioritySweep = runResearchSweep
    ? requestedTracks.map((firstTrack) => {
        const priority: ResearchTrackId[] = [
          firstTrack,
          ...baseOrder.filter((t) => t !== firstTrack),
        ];
        return {
          firstTrack,
          priority,
          ...runBotMatchup('balanced', 'balanced', games, {
            soldierAttackIncomeMode: mode,
            approachTimeSecOverride: approachTime,
            blueOverrides: {
              researchTrackPriority: priority,
            },
          }),
        };
      })
    : undefined;

  const manaAndSnowball = runManaCurve
    ? runManaAndSnowballProfile(soloSeeds, {
        soldierAttackIncomeMode: mode,
        approachTimeSecOverride: approachTime,
      })
    : undefined;

  console.log(
    JSON.stringify(
      {
        mode,
        approachTime,
        wallLayout,
        centralTowerCoverage,
        economyRules,
        combatStats: getCombatStatsSummary(),
        soloNpc,
        botMatchups,
        attackRatioSweep,
        researchPrioritySweep,
        manaAndSnowball,
      },
      null,
      2
    )
  );
}
