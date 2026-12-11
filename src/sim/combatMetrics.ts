import { COURTYARD_CROSSROAD_WIDTH, TOWER_PAD_COORDS } from '../render/geometry';
import { GAME_CONFIG } from './configLoader';
import { DERIVED_MAP } from './mapDerived';
import {
  CombatUnitCategory,
  buildCourtyardSupportPath,
  computePolylineLength,
} from './supportPath';
import { DIRECTIONS, Direction } from './types';
import { getCentralTowerDerivedRange } from './pathSampler';

export interface ApproachTimingRow {
  id: CombatUnitCategory;
  label: string;
  multiplier: number;
  timeSec: number;
  speedMps: number;
}

export interface SupportRouteRow {
  modeId: 'courtyard' | 'outerWall';
  modeLabel: string;
  segment: '인접 방향' | '반대 방향';
  distanceM: number;
  targetMoveSec: number;
  reactionDelaySec: number;
  requiredSpeedMps: number;
  speedMultiplier: number;
  exceedsWarning: boolean;
}

export interface UnitSupportSpeedRow {
  id: CombatUnitCategory;
  label: string;
  multiplier: number;
  normalSpeedMps: number;
  adjacentTimeSec: number;
  adjacentSpeedMps: number;
  adjacentRatioVsOwn: number;
  adjacentRatioVsBase: number;
  oppositeTimeSec: number;
  oppositeSpeedMps: number;
  oppositeRatioVsOwn: number;
  oppositeRatioVsBase: number;
  exceedsOwnWarning: boolean;
  exceedsAnyWarning: boolean;
}

export interface PreContactFiringRow {
  id: string;
  category: '타워' | '원거리 영웅';
  label: string;
  rangeFormula: string;
  rangeM: number;
  effectiveOutsideWallM: number;
  rawFiringSec: number;
  effectiveOutsideWallSec: number;
  note: string;
}

export interface LaneCoverageProbeRow {
  probeId: 'wallFront' | 'rangedHeroLine';
  probeLabel: string;
  distanceFromWallM: number;
  towerTierId: 'archer' | 'crossbow' | 'ballista';
  towerLabel: string;
  oldRangeM: number;
  newRangeM: number;
  oldLaneHits: number[]; // length 4 (lanes 1..4)
  newLaneHits: number[]; // length 4 (lanes 1..4)
}

export interface CombatMetricsSnapshot {
  laneSpacingM: number;
  approachLengthM: number;
  baseApproachTimeSec: number;
  baseSoldierSpeedMps: number;
  reactionDelaySec: number;
  adjacentTimeFactor: number;
  oppositeTimeFactor: number;
  adjacentTargetSec: number;
  oppositeTargetSec: number;
  speedWarningMultiplier: number;
  crossroadWidthM: number;
  courtyardAdjacentDistM: number;
  courtyardOppositeDistM: number;
  archerRangeM: number;
  crossbowRangeM: number;
  ballistaRangeM: number;
  centralTowerRangeM: number;
  centralTowerDamage: number;
  approachRows: ApproachTimingRow[];
  supportRouteRows: SupportRouteRow[];
  unitSupportRows: UnitSupportSpeedRow[];
  preContactFiringRows: PreContactFiringRow[];
  coverageRows: LaneCoverageProbeRow[];
}

function getDirBasis(dir: Direction): { dx: number; dz: number; rx: number; rz: number } {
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

/**
 * Counts how many of the 8 perimeter towers (4 gatehouses + 4 corners) cover
 * a given probe point (distFromWallM outside wall, laneOffsetX along wall).
 */
export function countCoveringTowersAtPoint(
  dir: Direction,
  distFromWallM: number,
  laneOffsetX: number,
  towerRangeM: number
): number {
  const { dx, dz, rx, rz } = getDirBasis(dir);
  const r = DERIVED_MAP.wallDistance + distFromWallM;
  const px = dx * r + rx * laneOffsetX;
  const pz = dz * r + rz * laneOffsetX;
  let hits = 0;
  for (let i = 0; i < TOWER_PAD_COORDS.length; i++) {
    const [tx, tz] = TOWER_PAD_COORDS[i];
    if (Math.hypot(px - tx, pz - tz) <= towerRangeM + 1e-6) {
      hits++;
    }
  }
  return hits;
}

export function computeLaneCoverageForDirection(
  dir: Direction,
  distFromWallM: number,
  towerRangeM: number
): number[] {
  return DERIVED_MAP.laneOffsets.map((offsetX) =>
    countCoveringTowersAtPoint(dir, distFromWallM, offsetX, towerRangeM)
  );
}

export function computeCombatMetrics(): CombatMetricsSnapshot {
  const combat = GAME_CONFIG.combat;
  const buildings = GAME_CONFIG.buildings;
  const units = GAME_CONFIG.units;

  const laneSpacingM = DERIVED_MAP.laneSpacing; // 6.4m
  const approachLengthM = DERIVED_MAP.approachLength;
  const baseApproachTimeSec = combat.approachTimeSec;
  const mult = combat.approachTimeMultipliers;
  const baseSoldierSpeedMps = Number(
    (approachLengthM / (baseApproachTimeSec * mult.soldier)).toFixed(3)
  );

  const approachRows: ApproachTimingRow[] = [
    {
      id: 'soldier',
      label: '일반병사',
      multiplier: mult.soldier,
      timeSec: Number((baseApproachTimeSec * mult.soldier).toFixed(2)),
      speedMps: Number((approachLengthM / (baseApproachTimeSec * mult.soldier)).toFixed(3)),
    },
    {
      id: 'hero',
      label: '영웅',
      multiplier: mult.hero,
      timeSec: Number((baseApproachTimeSec * mult.hero).toFixed(2)),
      speedMps: Number((approachLengthM / (baseApproachTimeSec * mult.hero)).toFixed(3)),
    },
    {
      id: 'giant',
      label: '거인족',
      multiplier: mult.giant,
      timeSec: Number((baseApproachTimeSec * mult.giant).toFixed(2)),
      speedMps: Number((approachLengthM / (baseApproachTimeSec * mult.giant)).toFixed(3)),
    },
    {
      id: 'assassin',
      label: '살수',
      multiplier: mult.assassin,
      timeSec: Number((baseApproachTimeSec * mult.assassin).toFixed(2)),
      speedMps: Number((approachLengthM / (baseApproachTimeSec * mult.assassin)).toFixed(3)),
    },
    {
      id: 'ranged',
      label: '원거리',
      multiplier: mult.ranged,
      timeSec: Number((baseApproachTimeSec * mult.ranged).toFixed(2)),
      speedMps: Number((approachLengthM / (baseApproachTimeSec * mult.ranged)).toFixed(3)),
    },
  ];

  // Confirmed Route: Courtyard Crossroad (Gate -> 6.6m Crossroad -> Target Gate)
  const wallD = DERIVED_MAP.wallDistance; // 18.88m
  const gateFrontR = wallD + 1.0; // 19.88m
  const outerCorner = wallD + combat.supportMove.outerCornerClearanceOffset; // 21.40m

  const reactionDelaySec = combat.supportMove.reactionDelaySec;
  const adjacentTimeFactor = combat.supportMove.adjacentTimeFactor;
  const oppositeTimeFactor = combat.supportMove.oppositeTimeFactor;
  const adjacentTargetSec = Number((baseApproachTimeSec * adjacentTimeFactor).toFixed(2));
  const oppositeTargetSec = Number((baseApproachTimeSec * oppositeTimeFactor).toFixed(2));
  const speedWarningMultiplier = combat.supportMove.speedWarningMultiplier;

  const courtyardAdjDist = computePolylineLength(buildCourtyardSupportPath('N', 'E'));
  const courtyardOppDist = computePolylineLength(buildCourtyardSupportPath('N', 'S'));

  const outerAdjDist = Number(
    (2 * Math.hypot(outerCorner, outerCorner - gateFrontR)).toFixed(2)
  );
  const outerOppDist = Number(
    (2 * Math.hypot(outerCorner, outerCorner - gateFrontR) + 2 * outerCorner).toFixed(2)
  );

  const makeSupportRow = (
    modeId: 'courtyard' | 'outerWall',
    modeLabel: string,
    segment: '인접 방향' | '반대 방향',
    distanceM: number,
    targetMoveSec: number
  ): SupportRouteRow => {
    const requiredSpeedMps = Number((distanceM / targetMoveSec).toFixed(3));
    const speedMultiplier = Number((requiredSpeedMps / baseSoldierSpeedMps).toFixed(2));
    return {
      modeId,
      modeLabel,
      segment,
      distanceM,
      targetMoveSec,
      reactionDelaySec,
      requiredSpeedMps,
      speedMultiplier,
      exceedsWarning: speedMultiplier > speedWarningMultiplier,
    };
  };

  const supportRouteRows: SupportRouteRow[] = [
    makeSupportRow('courtyard', '① 성 안마당(십자길) 가로지르기', '인접 방향', courtyardAdjDist, adjacentTargetSec),
    makeSupportRow('courtyard', '① 성 안마당(십자길) 가로지르기', '반대 방향', courtyardOppDist, oppositeTargetSec),
    makeSupportRow('outerWall', '② 성벽 바깥 우회', '인접 방향', outerAdjDist, adjacentTargetSec),
    makeSupportRow('outerWall', '② 성벽 바깥 우회', '반대 방향', outerOppDist, oppositeTargetSec),
  ];

  // Per-unit courtyard support speed & ratio check (applying approachTimeMultipliers)
  const unitSupportRows: UnitSupportSpeedRow[] = approachRows.map((ar) => {
    const adjTime = Number((adjacentTargetSec * ar.multiplier).toFixed(2));
    const oppTime = Number((oppositeTargetSec * ar.multiplier).toFixed(2));
    const adjSpeed = Number((courtyardAdjDist / adjTime).toFixed(3));
    const oppSpeed = Number((courtyardOppDist / oppTime).toFixed(3));
    const adjVsOwn = Number((adjSpeed / ar.speedMps).toFixed(2));
    const adjVsBase = Number((adjSpeed / baseSoldierSpeedMps).toFixed(2));
    const oppVsOwn = Number((oppSpeed / ar.speedMps).toFixed(2));
    const oppVsBase = Number((oppSpeed / baseSoldierSpeedMps).toFixed(2));
    const exceedsOwn =
      adjVsOwn > speedWarningMultiplier || oppVsOwn > speedWarningMultiplier;
    const exceedsAny =
      exceedsOwn || adjVsBase > speedWarningMultiplier || oppVsBase > speedWarningMultiplier;

    return {
      id: ar.id,
      label: ar.label,
      multiplier: ar.multiplier,
      normalSpeedMps: ar.speedMps,
      adjacentTimeSec: adjTime,
      adjacentSpeedMps: adjSpeed,
      adjacentRatioVsOwn: adjVsOwn,
      adjacentRatioVsBase: adjVsBase,
      oppositeTimeSec: oppTime,
      oppositeSpeedMps: oppSpeed,
      oppositeRatioVsOwn: oppVsOwn,
      oppositeRatioVsBase: oppVsBase,
      exceedsOwnWarning: exceedsOwn,
      exceedsAnyWarning: exceedsAny,
    };
  });

  // Tower & Hero Ranges (derived from laneSpacing * multiplier)
  const archerCfg = buildings.defenseTowers.archer;
  const crossbowCfg = archerCfg.evolutions['4'].find((e) => e.id === 'crossbow');
  const ballistaCfg = archerCfg.evolutions['7'].find((e) => e.id === 'ballista');

  const archerMult =
    'rangeLaneMultiplier' in archerCfg && typeof archerCfg.rangeLaneMultiplier === 'number'
      ? archerCfg.rangeLaneMultiplier
      : 1.6;
  const crossbowMult =
    crossbowCfg &&
    'rangeLaneMultiplier' in crossbowCfg &&
    typeof crossbowCfg.rangeLaneMultiplier === 'number'
      ? crossbowCfg.rangeLaneMultiplier
      : 2.0;
  const ballistaMult =
    ballistaCfg &&
    'rangeLaneMultiplier' in ballistaCfg &&
    typeof ballistaCfg.rangeLaneMultiplier === 'number'
      ? ballistaCfg.rangeLaneMultiplier
      : 2.5;

  const archerRangeM = Number((laneSpacingM * archerMult).toFixed(2));
  const crossbowRangeM = Number((laneSpacingM * crossbowMult).toFixed(2));
  const ballistaRangeM = Number((laneSpacingM * ballistaMult).toFixed(2));

  const centralDerived = getCentralTowerDerivedRange();
  const centralTowerRangeM = centralDerived.rangeM;
  const centralTowerDamage = buildings.centralTower.damage;

  const priestRange = units.heroes.priest.range;
  const mageRange = units.heroes.mage.range;
  const warlockRange = units.heroes.warlock.range;

  const makeFiringRow = (
    id: string,
    category: '타워' | '원거리 영웅',
    label: string,
    rangeFormula: string,
    rangeM: number,
    effectiveOutsideWallM: number,
    note: string
  ): PreContactFiringRow => ({
    id,
    category,
    label,
    rangeFormula,
    rangeM,
    effectiveOutsideWallM,
    rawFiringSec: Number((rangeM / baseSoldierSpeedMps).toFixed(2)),
    effectiveOutsideWallSec: Number((effectiveOutsideWallM / baseSoldierSpeedMps).toFixed(2)),
    note,
  });

  const preContactFiringRows: PreContactFiringRow[] = [
    makeFiringRow(
      'archer',
      '타워',
      '궁수탑 (기본)',
      `${laneSpacingM} × ${archerMult}`,
      archerRangeM,
      archerRangeM,
      '성문·모서리'
    ),
    makeFiringRow(
      'crossbow',
      '타워',
      '석궁탑 (4Lv 진화)',
      `${laneSpacingM} × ${crossbowMult}`,
      crossbowRangeM,
      crossbowRangeM,
      '값만 선반영'
    ),
    makeFiringRow(
      'ballista',
      '타워',
      '발리스터 (7Lv 진화)',
      `${laneSpacingM} × ${ballistaMult}`,
      ballistaRangeM,
      ballistaRangeM,
      '값만 선반영'
    ),
    makeFiringRow(
      'central',
      '타워',
      '중앙 기본타워',
      `${centralDerived.maxSwayContactDistM} + ${centralDerived.marginM}`,
      centralTowerRangeM,
      Number((centralTowerRangeM - wallD).toFixed(2)),
      `공격력 ${centralTowerDamage} (독립 설정), 최외곽 접촉점 +${centralDerived.marginM}m`
    ),
    makeFiringRow('priest', '원거리 영웅', '사제 (임시)', '고정 6.0m', priestRange, priestRange, '성벽 앞 방어선'),
    makeFiringRow('mage', '원거리 영웅', '마법사 (임시)', '고정 7.0m', mageRange, mageRange, '성벽 앞 방어선'),
    makeFiringRow('warlock', '원거리 영웅', '흑마법사 (임시)', '고정 8.0m', warlockRange, warlockRange, '성벽 앞 방어선'),
  ];

  // Lane coverage comparison (Old 7/10/13 vs New 10.24/12.80/16.00)
  // Compute across all 4 directions to confirm rotational symmetry (N as canonical, check all 4 equal)
  const tiers: {
    id: 'archer' | 'crossbow' | 'ballista';
    label: string;
    oldRangeM: number;
    newRangeM: number;
  }[] = [
    { id: 'archer', label: '궁수탑', oldRangeM: 7.0, newRangeM: archerRangeM },
    { id: 'crossbow', label: '석궁탑', oldRangeM: 10.0, newRangeM: crossbowRangeM },
    { id: 'ballista', label: '발리스터', oldRangeM: 13.0, newRangeM: ballistaRangeM },
  ];
  const probes: { id: 'wallFront' | 'rangedHeroLine'; label: string; dist: number }[] = [
    { id: 'wallFront', label: '① 벽 앞 1.5m (접촉)', dist: 1.5 },
    { id: 'rangedHeroLine', label: '② 벽 앞 8.0m (원거리 영웅)', dist: 8.0 },
  ];

  const coverageRows: LaneCoverageProbeRow[] = [];
  for (const probe of probes) {
    for (const tier of tiers) {
      // Verify consistency across all 4 cardinal directions
      const perDirNew = DIRECTIONS.map((d) =>
        computeLaneCoverageForDirection(d, probe.dist, tier.newRangeM)
      );
      const oldHits = computeLaneCoverageForDirection('N', probe.dist, tier.oldRangeM);
      const newHits = perDirNew[0];
      coverageRows.push({
        probeId: probe.id,
        probeLabel: probe.label,
        distanceFromWallM: probe.dist,
        towerTierId: tier.id,
        towerLabel: tier.label,
        oldRangeM: tier.oldRangeM,
        newRangeM: tier.newRangeM,
        oldLaneHits: oldHits,
        newLaneHits: newHits,
      });
    }
  }

  return {
    laneSpacingM,
    approachLengthM,
    baseApproachTimeSec,
    baseSoldierSpeedMps,
    reactionDelaySec,
    adjacentTimeFactor,
    oppositeTimeFactor,
    adjacentTargetSec,
    oppositeTargetSec,
    speedWarningMultiplier,
    crossroadWidthM: COURTYARD_CROSSROAD_WIDTH,
    courtyardAdjacentDistM: courtyardAdjDist,
    courtyardOppositeDistM: courtyardOppDist,
    archerRangeM,
    crossbowRangeM,
    ballistaRangeM,
    centralTowerRangeM,
    centralTowerDamage,
    approachRows,
    supportRouteRows,
    unitSupportRows,
    preContactFiringRows,
    coverageRows,
  };
}
