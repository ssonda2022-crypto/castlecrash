import { GAME_CONFIG } from './configLoader';
import { Direction } from './types';

const MAP = GAME_CONFIG.map;
const BASE = MAP.baseCastle;

export type LaneCountOption = 4 | 6;

export interface DerivedMapMetrics {
  castleScale: number;
  laneCount: LaneCountOption;
  approachLength: number;
  islandMargin: number;
  wallDistance: number;
  spawnDistance: number;
  islandRadius: number;
  centerOffsetFromOrigin: number;
  courtyardSize: number;
  wallWidth: number;
  wallHeight: number;
  keepHeight: number;
  gateWidth: number;
  towerSlotDistance: number;
  approachWidth: number;
  approachArea: number;
  visualRoadWidth: number;
  forecourtRadius: number;
  laneOffsets: number[];
  laneSpacing: number;
  unitBodyDiameter: number;
  separationRadius: number;
  adjacentSupportDistance: number;
  oppositeSupportDistance: number;
  defenderCrossDirectionSpeed: number;
  oppositeDirectionSpeed: number;
  unitHeights: {
    soldier: number;
    hero: number;
    giant: number;
  };
  unitWalkSpeeds: {
    soldier: number;
    hero: number;
    giant: number;
    assassin: number;
    ranged: number;
  };
  pathWaypoints: Record<Direction, [number, number][]>;
}

function makeWaypoints(
  dir: Direction,
  wallDistance: number,
  spawnDistance: number,
  approachLength: number
): [number, number][] {
  const d0 = spawnDistance;
  const d1 = Number((wallDistance + approachLength * 0.745).toFixed(2));
  const d2 = Number((wallDistance + approachLength * 0.454).toFixed(2));
  const d3 = Number((wallDistance + approachLength * 0.199).toFixed(2));
  const d4 = wallDistance;

  switch (dir) {
    case 'N':
      return [
        [0, -d0],
        [-2.3, -d1],
        [2.1, -d2],
        [-0.7, -d3],
        [0, -d4],
      ];
    case 'E':
      return [
        [d0, 0],
        [d1, -2.2],
        [d2, 2.3],
        [d3, -0.8],
        [d4, 0],
      ];
    case 'S':
      return [
        [0, d0],
        [2.4, d1],
        [-2.0, d2],
        [0.8, d3],
        [0, d4],
      ];
    case 'W':
      return [
        [-d0, 0],
        [-d1, 2.1],
        [-d2, -2.2],
        [-d3, 0.7],
        [-d4, 0],
      ];
  }
}

export function computeLaneOffsets(
  castleScale: number,
  laneCount: LaneCountOption
): { offsets: number[]; spacing: number } {
  if (laneCount === 6) {
    const baseOffsets = [-3.5, -2.1, -0.7, 0.7, 2.1, 3.5];
    return {
      offsets: baseOffsets.map((v) => Number((v * castleScale).toFixed(2))),
      spacing: Number((1.4 * castleScale).toFixed(2)),
    };
  }
  const baseOffsets = [-3.0, -1.0, 1.0, 3.0];
  return {
    offsets: baseOffsets.map((v) => Number((v * castleScale).toFixed(2))),
    spacing: Number((2.0 * castleScale).toFixed(2)),
  };
}

export function computeDerivedMapForScale(
  castleScale: number,
  laneCountOverride?: LaneCountOption
): DerivedMapMetrics {
  const laneCount: LaneCountOption =
    laneCountOverride ?? (MAP.lanes.count === 6 ? 6 : 4);
  const approachLength = MAP.approachLength;
  const islandMargin = MAP.islandMargin;

  const wallDistance = Number((BASE.wallDistance * castleScale).toFixed(2));
  const spawnDistance = Number((wallDistance + approachLength).toFixed(2));
  const islandRadius = Number((spawnDistance + islandMargin).toFixed(2));

  const courtyardSize = Number((BASE.courtyardSize * castleScale).toFixed(2));
  const wallWidth = Number((BASE.wallWidth * castleScale).toFixed(2));
  const wallHeight = Number((BASE.wallHeight * MAP.wallHeightScale).toFixed(3));
  const keepHeight = Number((BASE.keepHeight * MAP.keepHeightScale).toFixed(3));
  const gateWidth = Number((BASE.gateWidth * castleScale).toFixed(2));
  const towerSlotDistance = Number((BASE.towerSlotDistance * castleScale).toFixed(2));

  const centerOffsetFromOrigin = Number(
    (islandRadius + MAP.island.gapBetweenIslands * 0.5).toFixed(2)
  );

  const approachWidth = courtyardSize;
  const approachArea = Number((approachWidth * approachLength).toFixed(2));
  const { offsets: laneOffsets, spacing: laneSpacing } = computeLaneOffsets(
    castleScale,
    laneCount
  );

  // Unit sizes x1.6 (soldier 0.8 / hero 1.4 / giant 2.0, body diameter 1.04, sep radius 1.44)
  const refWallH = MAP.unitSizeReference.baseWallHeight;
  const unitHeights = {
    soldier: Number((refWallH * MAP.unitSizeReference.soldierRatio).toFixed(3)),
    hero: Number((refWallH * MAP.unitSizeReference.heroRatio).toFixed(3)),
    giant: Number((refWallH * MAP.unitSizeReference.giantRatio).toFixed(3)),
  };

  // Perimeter support distances around the castle & auto-computed speeds = distance / targetTime
  const combatCfg = GAME_CONFIG.combat;
  const baseApproachSec = combatCfg.approachTimeSec;
  const adjacentTargetSec = baseApproachSec * combatCfg.supportMove.adjacentTimeFactor;
  const oppositeTargetSec = baseApproachSec * combatCfg.supportMove.oppositeTimeFactor;

  const adjacentSupportDistance = Number((wallDistance * 2.28).toFixed(2));
  const oppositeSupportDistance = Number((wallDistance * 4.05).toFixed(2));
  const defenderCrossDirectionSpeed = Number(
    (adjacentSupportDistance / adjacentTargetSec).toFixed(3)
  );
  const oppositeDirectionSpeed = Number(
    (oppositeSupportDistance / oppositeTargetSec).toFixed(3)
  );

  const mult = combatCfg.approachTimeMultipliers;
  const unitWalkSpeeds = {
    soldier: Number((approachLength / (baseApproachSec * mult.soldier)).toFixed(3)),
    hero: Number((approachLength / (baseApproachSec * mult.hero)).toFixed(3)),
    giant: Number((approachLength / (baseApproachSec * mult.giant)).toFixed(3)),
    assassin: Number((approachLength / (baseApproachSec * mult.assassin)).toFixed(3)),
    ranged: Number((approachLength / (baseApproachSec * mult.ranged)).toFixed(3)),
  };

  return {
    castleScale,
    laneCount,
    approachLength,
    islandMargin,
    wallDistance,
    spawnDistance,
    islandRadius,
    centerOffsetFromOrigin,
    courtyardSize,
    wallWidth,
    wallHeight,
    keepHeight,
    gateWidth,
    towerSlotDistance,
    approachWidth,
    approachArea,
    visualRoadWidth: MAP.approachZone.visualRoadWidth,
    forecourtRadius: MAP.approachZone.forecourtRadius,
    laneOffsets,
    laneSpacing,
    unitBodyDiameter: MAP.unitSizeReference.bodyDiameter,
    separationRadius: MAP.unitNavigation.separationRadius,
    adjacentSupportDistance,
    oppositeSupportDistance,
    defenderCrossDirectionSpeed,
    oppositeDirectionSpeed,
    unitHeights,
    unitWalkSpeeds,
    pathWaypoints: {
      N: makeWaypoints('N', wallDistance, spawnDistance, approachLength),
      E: makeWaypoints('E', wallDistance, spawnDistance, approachLength),
      S: makeWaypoints('S', wallDistance, spawnDistance, approachLength),
      W: makeWaypoints('W', wallDistance, spawnDistance, approachLength),
    },
  };
}

export const DERIVED_MAP: DerivedMapMetrics = computeDerivedMapForScale(MAP.castleScale);

export const PERIMETER_TOWER_COORDS: readonly [number, number][] = [
  [-DERIVED_MAP.wallDistance, -DERIVED_MAP.wallDistance], // 0: NW
  [0.0, -DERIVED_MAP.wallDistance],                       // 1: N gate
  [DERIVED_MAP.wallDistance, -DERIVED_MAP.wallDistance],  // 2: NE
  [DERIVED_MAP.wallDistance, 0.0],                        // 3: E gate
  [DERIVED_MAP.wallDistance, DERIVED_MAP.wallDistance],   // 4: SE
  [0.0, DERIVED_MAP.wallDistance],                        // 5: S gate
  [-DERIVED_MAP.wallDistance, DERIVED_MAP.wallDistance],  // 6: SW
  [-DERIVED_MAP.wallDistance, 0.0],                       // 7: W gate
] as const;

export const PERIMETER_TOWER_HEIGHTS: readonly number[] = [
  2.22, 2.74, 2.22, 2.74, 2.22, 2.74, 2.22, 2.74,
] as const;

export const COURTYARD_SLOT_COORDS: readonly [number, number][] = (
  MAP.courtyardSlots as [number, number][]
).map(([x, z]) => [x, z] as const);


