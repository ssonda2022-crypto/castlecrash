import { GAME_CONFIG } from './configLoader';
import { DERIVED_MAP } from './mapDerived';
import { Direction, WallState } from './types';

export type CombatUnitCategory = 'soldier' | 'hero' | 'giant' | 'assassin' | 'ranged';

export interface SupportPoint {
  x: number;
  z: number;
}

export interface SupportTransitState {
  fromDir: Direction;
  toDir: Direction;
  unitCategory: CombatUnitCategory;
  waypoints: SupportPoint[];
  waypointIndex: number;
  reactionRemainingSec: number;
  speedMps: number;
  isHurrying: boolean;
}

function dirVec(dir: Direction): SupportPoint {
  switch (dir) {
    case 'N':
      return { x: 0, z: -1 };
    case 'E':
      return { x: 1, z: 0 };
    case 'S':
      return { x: 0, z: 1 };
    case 'W':
      return { x: -1, z: 0 };
  }
}

function isOppositeDirs(a: Direction, b: Direction): boolean {
  return (
    (a === 'N' && b === 'S') ||
    (a === 'S' && b === 'N') ||
    (a === 'E' && b === 'W') ||
    (a === 'W' && b === 'E')
  );
}

/**
 * Builds the confirmed Stage 1.9 Courtyard Crossroad Support Path:
 * Gate -> 6.6m Cruciform Flagstone Crossroad (bypassing Keep plinth) -> Target Gate.
 * If either face's wall is breached, defenders may enter/exit through the wall breach gap directly.
 */
export function buildCourtyardSupportPath(
  fromDir: Direction,
  toDir: Direction,
  walls?: Record<Direction, Pick<WallState, 'breached'>>
): SupportPoint[] {
  if (fromDir === toDir) return [];

  const wallD = DERIVED_MAP.wallDistance; // 18.88m
  const forecourtD = wallD + 1.0; // 19.88m
  const keepClear = GAME_CONFIG.combat.supportMove.courtyardKeepClearanceOffset; // 5.2m
  const breachGapLateral = 6.2; // passes directly through breached palisade wing opening

  const vFrom = dirVec(fromDir);
  const vTo = dirVec(toDir);
  const pts: SupportPoint[] = [];

  const fromBreached = walls?.[fromDir]?.breached ?? false;
  const toBreached = walls?.[toDir]?.breached ?? false;

  // 1. Exit source forecourt through gate or breached wall gap
  if (fromBreached && !isOppositeDirs(fromDir, toDir)) {
    const shiftX = vTo.x * breachGapLateral;
    const shiftZ = vTo.z * breachGapLateral;
    pts.push({ x: vFrom.x * forecourtD + shiftX, z: vFrom.z * forecourtD + shiftZ });
    pts.push({ x: vFrom.x * wallD + shiftX, z: vFrom.z * wallD + shiftZ });
  } else {
    pts.push({ x: vFrom.x * forecourtD, z: vFrom.z * forecourtD });
    pts.push({ x: vFrom.x * wallD, z: vFrom.z * wallD });
  }

  // 2. Traverse 6.6m cruciform flagstone crossroad around central Keep plinth (±5.2m)
  if (isOppositeDirs(fromDir, toDir)) {
    // Skirt along the east/north flank of the Keep plinth along the crossroad junction
    const sideX = vFrom.z !== 0 ? keepClear : 0;
    const sideZ = vFrom.x !== 0 ? keepClear : 0;
    pts.push({ x: vFrom.x * keepClear, z: vFrom.z * keepClear });
    pts.push({ x: sideX, z: sideZ });
    pts.push({ x: vTo.x * keepClear, z: vTo.z * keepClear });
  } else {
    // Turn onto perpendicular crossroad arm cleanly outside Keep corner (skip gate-arm detour if breached)
    if (!fromBreached) {
      pts.push({ x: vFrom.x * keepClear, z: vFrom.z * keepClear });
    }
    if (!toBreached) {
      pts.push({ x: vTo.x * keepClear, z: vTo.z * keepClear });
    }
  }

  // 3. Exit target gate or breached wall gap into destination forecourt
  if (toBreached && !isOppositeDirs(fromDir, toDir)) {
    const shiftX = vFrom.x * breachGapLateral;
    const shiftZ = vFrom.z * breachGapLateral;
    pts.push({ x: vTo.x * wallD + shiftX, z: vTo.z * wallD + shiftZ });
    pts.push({ x: vTo.x * forecourtD + shiftX, z: vTo.z * forecourtD + shiftZ });
  } else {
    pts.push({ x: vTo.x * wallD, z: vTo.z * wallD });
    pts.push({ x: vTo.x * forecourtD, z: vTo.z * forecourtD });
  }

  return pts;
}

export function computePolylineLength(pts: SupportPoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
  }
  return Number(len.toFixed(2));
}

export function createSupportTransitState(
  fromDir: Direction,
  toDir: Direction,
  unitCategory: CombatUnitCategory,
  walls?: Record<Direction, Pick<WallState, 'breached'>>,
  approachTimeSecOverride?: number
): SupportTransitState {
  const waypoints = buildCourtyardSupportPath(fromDir, toDir, walls);
  const dist = computePolylineLength(waypoints);
  const combat = GAME_CONFIG.combat;
  const mult = combat.approachTimeMultipliers[unitCategory];
  const approachSec = approachTimeSecOverride ?? combat.approachTimeSec;
  const baseTime =
    approachSec *
    (isOppositeDirs(fromDir, toDir)
      ? combat.supportMove.oppositeTimeFactor
      : combat.supportMove.adjacentTimeFactor);
  const targetDuration = baseTime * mult;
  const speedMps = targetDuration > 0 ? dist / targetDuration : DERIVED_MAP.unitWalkSpeeds[unitCategory];

  return {
    fromDir,
    toDir,
    unitCategory,
    waypoints,
    waypointIndex: 0,
    reactionRemainingSec: combat.supportMove.reactionDelaySec,
    speedMps,
    isHurrying: waypoints.length > 0,
  };
}

/**
 * Advances a unit along its courtyard support path; clears isHurrying once arrived.
 */
export function stepSupportTransit(
  pos: SupportPoint,
  transit: SupportTransitState,
  dt: number
): boolean {
  if (!transit.isHurrying || transit.waypointIndex >= transit.waypoints.length) {
    transit.isHurrying = false;
    return false;
  }
  if (transit.reactionRemainingSec > 0) {
    transit.reactionRemainingSec = Math.max(0, transit.reactionRemainingSec - dt);
    return true;
  }

  let budget = transit.speedMps * dt;
  while (budget > 0 && transit.waypointIndex < transit.waypoints.length) {
    const wp = transit.waypoints[transit.waypointIndex];
    const dx = wp.x - pos.x;
    const dz = wp.z - pos.z;
    const d = Math.hypot(dx, dz);
    if (d <= budget) {
      pos.x = wp.x;
      pos.z = wp.z;
      budget -= d;
      transit.waypointIndex++;
    } else if (d > 0.0001) {
      pos.x += (dx / d) * budget;
      pos.z += (dz / d) * budget;
      budget = 0;
    } else {
      transit.waypointIndex++;
    }
  }

  if (transit.waypointIndex >= transit.waypoints.length) {
    transit.isHurrying = false;
    return false;
  }
  return true;
}
