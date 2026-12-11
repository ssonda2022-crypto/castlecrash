import { GAME_CONFIG } from './configLoader';
import { DERIVED_MAP } from './mapDerived';
import { DIRECTIONS, Direction } from './types';

export interface Vec2 {
  x: number;
  z: number;
}

/**
 * Pure TypeScript Catmull-Rom 2D spline evaluator
 * (zero Three.js or DOM dependency for headless simulation).
 */
function catmullRomSegment(
  p0: Vec2,
  p1: Vec2,
  p2: Vec2,
  p3: Vec2,
  t: number
): Vec2 {
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x:
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    z:
      0.5 *
      (2 * p1.z +
        (-p0.z + p2.z) * t +
        (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 +
        (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3),
  };
}

export function getDirectionWaypoints(dir: Direction): Vec2[] {
  const raw = DERIVED_MAP.pathWaypoints[dir];
  return raw.map(([x, z]) => ({ x, z }));
}

export function sampleCenterlineAt(dir: Direction, progress01: number): {
  pos: Vec2;
  tangent: Vec2;
} {
  const pts = getDirectionWaypoints(dir);
  const clamped = Math.max(0, Math.min(1, progress01));
  const segCount = pts.length - 1;
  const scaled = clamped * segCount;
  const segIdx = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - segIdx;

  const p0 = pts[Math.max(0, segIdx - 1)];
  const p1 = pts[segIdx];
  const p2 = pts[Math.min(pts.length - 1, segIdx + 1)];
  const p3 = pts[Math.min(pts.length - 1, segIdx + 2)];

  const pos = catmullRomSegment(p0, p1, p2, p3, localT);

  const eps = 0.01;
  const tNext = Math.min(1, localT + eps);
  const tPrev = Math.max(0, localT - eps);
  const a = catmullRomSegment(p0, p1, p2, p3, tPrev);
  const b = catmullRomSegment(p0, p1, p2, p3, tNext);
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  return {
    pos,
    tangent: { x: dx / len, z: dz / len },
  };
}

/**
 * Evaluates unit world-local position on an island using the curved road centerline
 * plus simulation-only lateral lane offset (no visible lane markings in 3D).
 */
export function sampleLanePathPosition(
  dir: Direction,
  progress01: number,
  laneIndex: number
): Vec2 {
  const { pos, tangent } = sampleCenterlineAt(dir, progress01);
  const offsets = DERIVED_MAP.laneOffsets;
  const clampedLane = Math.max(0, Math.min(offsets.length - 1, laneIndex));
  const lateralOffset = offsets[clampedLane];

  // Taper lateral offset smoothly near the castle gate (progress > 0.85) so units funnel into the gatehouse
  const funnel =
    progress01 > 0.85
      ? Math.max(0.28, 1 - ((progress01 - 0.85) / 0.15) * 0.72)
      : 1.0;

  // Right-hand perpendicular to tangent in XZ plane
  const rightX = -tangent.z;
  const rightZ = tangent.x;

  return {
    x: pos.x + rightX * lateralOffset * funnel,
    z: pos.z + rightZ * lateralOffset * funnel,
  };
}

interface ArcTable {
  totalLength: number;
  contactLength: number;
  samples: { s: number; progress: number; x: number; z: number; tx: number; tz: number }[];
}

const ARC_TABLES: Partial<Record<Direction, ArcTable>> = {};

function getArcTable(dir: Direction): ArcTable {
  const cached = ARC_TABLES[dir];
  if (cached) return cached;

  const steps = 200;
  const samples: ArcTable['samples'] = [];
  let accum = 0;
  let prevX = 0;
  let prevZ = 0;

  for (let i = 0; i <= steps; i++) {
    const p = i / steps;
    const { pos, tangent } = sampleCenterlineAt(dir, p);
    if (i > 0) {
      accum += Math.hypot(pos.x - prevX, pos.z - prevZ);
    }
    prevX = pos.x;
    prevZ = pos.z;
    samples.push({
      s: accum,
      progress: p,
      x: pos.x,
      z: pos.z,
      tx: tangent.x,
      tz: tangent.z,
    });
  }

  const totalLength = accum;
  const table: ArcTable = {
    totalLength,
    contactLength: totalLength,
    samples,
  };
  ARC_TABLES[dir] = table;
  return table;
}

export function getCurvedPathLength(dir: Direction): number {
  return getArcTable(dir).totalLength;
}

const WALL_CONTACT_CURVE_CACHE: Record<string, number> = {};

export function getCurveLengthToWallContact(dir: Direction, contactOffsetM: number): number {
  const key = `${dir}:${contactOffsetM}`;
  const cached = WALL_CONTACT_CURVE_CACHE[key];
  if (cached !== undefined) return cached;

  const table = getArcTable(dir);
  const targetRadialDist = DERIVED_MAP.wallDistance + Math.max(0, contactOffsetM);
  for (let i = 0; i < table.samples.length; i++) {
    const sample = table.samples[i];
    const radial = Math.hypot(sample.x, sample.z);
    if (radial <= targetRadialDist) {
      WALL_CONTACT_CURVE_CACHE[key] = sample.s;
      return sample.s;
    }
  }
  WALL_CONTACT_CURVE_CACHE[key] = table.totalLength;
  return table.totalLength;
}

export function sampleCenterlineByDistance(
  dir: Direction,
  distAlongCurve: number
): {
  pos: Vec2;
  tangent: Vec2;
  progress: number;
} {
  const table = getArcTable(dir);
  const clamped = Math.max(0, Math.min(table.totalLength, distAlongCurve));
  const samples = table.samples;

  let lo = 0;
  let hi = samples.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].s <= clamped) lo = mid;
    else hi = mid;
  }

  const a = samples[lo];
  const b = samples[hi];
  const span = b.s - a.s;
  const f = span > 1e-6 ? (clamped - a.s) / span : 0;

  const tx = a.tx + (b.tx - a.tx) * f;
  const tz = a.tz + (b.tz - a.tz) * f;
  const tLen = Math.hypot(tx, tz) || 1;

  return {
    pos: {
      x: a.x + (b.x - a.x) * f,
      z: a.z + (b.z - a.z) * f,
    },
    tangent: { x: tx / tLen, z: tz / tLen },
    progress: a.progress + (b.progress - a.progress) * f,
  };
}

function getCardinalPerp(dir: Direction): Vec2 {
  switch (dir) {
    case 'N':
      return { x: 1, z: 0 };
    case 'E':
      return { x: 0, z: 1 };
    case 'S':
      return { x: -1, z: 0 };
    case 'W':
      return { x: 0, z: -1 };
  }
}

/**
 * Evaluates NPC world-local position along curved centerline + 4-lane offset (-9.6/-3.2/+3.2/+9.6)
 * plus low-frequency lateral sway (+-0.4m), clamped within wall half-width.
 */
export function sampleNpcApproachPosition(
  dir: Direction,
  distAlongCurve: number,
  laneIndex: number,
  swayOffsetM: number
): { pos: Vec2; tangent: Vec2 } {
  const { pos, tangent } = sampleCenterlineByDistance(dir, distAlongCurve);
  const offsets = DERIVED_MAP.laneOffsets;
  const clampedLane = Math.max(0, Math.min(offsets.length - 1, laneIndex));
  const maxLateral = DERIVED_MAP.wallWidth * 0.47;
  const lateral = Math.max(
    -maxLateral,
    Math.min(maxLateral, offsets[clampedLane] + swayOffsetM)
  );
  const perp = getCardinalPerp(dir);
  return {
    pos: {
      x: pos.x + perp.x * lateral,
      z: pos.z + perp.z * lateral,
    },
    tangent,
  };
}

export interface WallContactPoint {
  direction: Direction;
  lane: number;
  x: number;
  z: number;
  centerDistance: number;
  maxSwayDistance: number;
}

export function getWallContactPoints(): WallContactPoint[] {
  const npcCfg = GAME_CONFIG.combat.npcCombat;
  const contactOffset = npcCfg.wallContactOffsetM;
  const swayAmp = npcCfg.lateralSwayAmplitudeM;
  const laneCount = DERIVED_MAP.laneCount;
  const points: WallContactPoint[] = [];

  for (const dir of DIRECTIONS) {
    const contactCurveDist = getCurveLengthToWallContact(dir, contactOffset);
    for (let lane = 0; lane < laneCount; lane++) {
      const centerSample = sampleNpcApproachPosition(dir, contactCurveDist, lane, 0).pos;
      const swayPlus = sampleNpcApproachPosition(dir, contactCurveDist, lane, swayAmp).pos;
      const swayMinus = sampleNpcApproachPosition(dir, contactCurveDist, lane, -swayAmp).pos;
      const centerDistance = Math.hypot(centerSample.x, centerSample.z);
      const maxSwayDistance = Math.max(
        centerDistance,
        Math.hypot(swayPlus.x, swayPlus.z),
        Math.hypot(swayMinus.x, swayMinus.z)
      );
      points.push({
        direction: dir,
        lane,
        x: centerSample.x,
        z: centerSample.z,
        centerDistance,
        maxSwayDistance,
      });
    }
  }
  return points;
}

let CENTRAL_TOWER_RANGE_CACHE: {
  maxCenterContactDistM: number;
  maxSwayContactDistM: number;
  marginM: number;
  rangeM: number;
} | null = null;

export function getCentralTowerDerivedRange(): {
  maxCenterContactDistM: number;
  maxSwayContactDistM: number;
  marginM: number;
  rangeM: number;
} {
  if (CENTRAL_TOWER_RANGE_CACHE) return CENTRAL_TOWER_RANGE_CACHE;
  const pts = getWallContactPoints();
  let maxCenterContactDistM = 0;
  let maxSwayContactDistM = 0;
  for (const p of pts) {
    if (p.centerDistance > maxCenterContactDistM) maxCenterContactDistM = p.centerDistance;
    if (p.maxSwayDistance > maxSwayContactDistM) maxSwayContactDistM = p.maxSwayDistance;
  }
  const marginM = GAME_CONFIG.buildings.centralTower.rangeMarginBeyondWallContactM ?? 1.5;
  const rangeM = Number((maxSwayContactDistM + marginM).toFixed(2));
  CENTRAL_TOWER_RANGE_CACHE = {
    maxCenterContactDistM: Number(maxCenterContactDistM.toFixed(2)),
    maxSwayContactDistM: Number(maxSwayContactDistM.toFixed(2)),
    marginM,
    rangeM,
  };
  return CENTRAL_TOWER_RANGE_CACHE;
}


