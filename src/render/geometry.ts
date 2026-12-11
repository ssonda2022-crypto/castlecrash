import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GAME_CONFIG } from '../sim/configLoader';
import { COURTYARD_SLOT_COORDS, DERIVED_MAP } from '../sim/mapDerived';
import { sampleCenterlineAt } from '../sim/pathSampler';
import {
  DIRECTIONS,
  Direction,
  SlotSelection,
  TOWER_SLOTS_META,
  TeamId,
} from '../sim/types';
import { PaletteMaterials } from './materials';

const MAP = GAME_CONFIG.map;
const SCALE = DERIVED_MAP.castleScale;

export const ISLAND_RADIUS = DERIVED_MAP.islandRadius;
export const WALL_DISTANCE = DERIVED_MAP.wallDistance;

// 8 unique perimeter tower slots: 4 corners straddling walls + 4 gatehouse roof decks
export const TOWER_PAD_COORDS: readonly [number, number][] = [
  [-WALL_DISTANCE, -WALL_DISTANCE], // 0: NW corner (N + W)
  [0.0, -WALL_DISTANCE],            // 1: N gatehouse roof (N)
  [WALL_DISTANCE, -WALL_DISTANCE],  // 2: NE corner (N + E)
  [WALL_DISTANCE, 0.0],             // 3: E gatehouse roof (E)
  [WALL_DISTANCE, WALL_DISTANCE],   // 4: SE corner (E + S)
  [0.0, WALL_DISTANCE],             // 5: S gatehouse roof (S)
  [-WALL_DISTANCE, WALL_DISTANCE],  // 6: SW corner (S + W)
  [-WALL_DISTANCE, 0.0],            // 7: W gatehouse roof (W)
] as const;

export const TOWER_PAD_HEIGHTS: readonly number[] = [
  2.22, 2.74, 2.22, 2.74, 2.22, 2.74, 2.22, 2.74,
] as const;

// 8 production building slots derived from map.json courtyardSlots
export const COURTYARD_COORDS: readonly [number, number][] = COURTYARD_SLOT_COORDS;

export const COURTYARD_CROSSROAD_WIDTH = 6.6;

export type WallDamageStage = 'intact' | 'damaged' | 'critical' | 'breached';
export type CourtyardBuildingVisualType =
  | 'barracks'
  | 'researchLab'
  | 'repairCenter';

export interface WallVisualUnit {
  group: THREE.Group;
  baseLocalPos: THREE.Vector3;
  stageGroups: Record<WallDamageStage, THREE.Group>;
  flagMesh: THREE.Mesh;
}

export interface CourtyardSlotVisual {
  models: Record<CourtyardBuildingVisualType, THREE.Group>;
}

export interface IslandVisualRefs {
  team: TeamId;
  root: THREE.Group;
  walls: Record<Direction, WallVisualUnit>;
  towerPadsInstanced: THREE.InstancedMesh;
  courtyardPadsInstanced: THREE.InstancedMesh;
  courtyardSlots: CourtyardSlotVisual[];
  npcIncomingBeacons: Record<Direction, THREE.Group>;
  directionAnchors: Record<Direction, THREE.Object3D>;
  selectionRing: THREE.Mesh;
  flagMesh: THREE.Mesh;
  flagBaseY: number;
  windmillBlades: THREE.Mesh[];
  pathTestMarkers: THREE.Mesh[];
  disposables: THREE.BufferGeometry[];
}

function createSeededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashCoord3(x: number, y: number, z: number, seed: number): number {
  const ix = Math.round(x * 1000);
  const iy = Math.round(y * 1000);
  const iz = Math.round(z * 1000);
  let h = (ix * 374761393 + iy * 668265263 + iz * 2147483647 + seed * 1597334677) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = h ^ (h >>> 16);
  return ((h >>> 0) % 10000) / 10000;
}

function getDirectionRotation(dir: Direction): number {
  switch (dir) {
    case 'N':
      return 0;
    case 'E':
      return -Math.PI / 2;
    case 'S':
      return Math.PI;
    case 'W':
      return Math.PI / 2;
  }
}

function prepForMerge(
  geo: THREE.BufferGeometry,
  matrix?: THREE.Matrix4
): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (matrix) {
    g.applyMatrix4(matrix);
  }
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (g.attributes.uv1) g.deleteAttribute('uv1');
  g.computeVertexNormals();
  return g;
}

function mergeBucket(
  geos: THREE.BufferGeometry[],
  disposables: THREE.BufferGeometry[]
): THREE.BufferGeometry {
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) {
    const fallback = new THREE.BoxGeometry(0.1, 0.1, 0.1);
    disposables.push(fallback);
    return fallback;
  }
  merged.computeVertexNormals();
  disposables.push(merged);
  return merged;
}

function buildPolygonSlabGeometry(
  points: THREE.Vector2[],
  topY: number,
  bottomY: number,
  topScale = 1.0,
  bottomScale = 1.0,
  includeTopCap = false
): THREE.BufferGeometry {
  const n = points.length;
  const positions: number[] = [];

  if (includeTopCap) {
    for (let i = 0; i < n; i++) {
      const a = points[i];
      const b = points[(i + 1) % n];
      positions.push(
        0, topY, 0,
        b.x * topScale, topY, b.y * topScale,
        a.x * topScale, topY, a.y * topScale
      );
    }
  }

  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    positions.push(
      0, bottomY, 0,
      a.x * bottomScale, bottomY, a.y * bottomScale,
      b.x * bottomScale, bottomY, b.y * bottomScale
    );
  }

  for (let i = 0; i < n; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const axT = a.x * topScale;
    const azT = a.y * topScale;
    const bxT = b.x * topScale;
    const bzT = b.y * topScale;
    const axB = a.x * bottomScale;
    const azB = a.y * bottomScale;
    const bxB = b.x * bottomScale;
    const bzB = b.y * bottomScale;

    positions.push(
      axT, topY, azT,
      bxT, topY, bzT,
      bxB, bottomY, bzB,

      axT, topY, azT,
      bxB, bottomY, bzB,
      axB, bottomY, azB
    );
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Irregular organic ground blotch (zero hexagons) for subtle ±8% teal grass variation.
 */
function buildOrganicBlotchGeometry(
  rx: number,
  rz: number,
  seed: number
): THREE.BufferGeometry {
  const pts = 14;
  const ring: THREE.Vector2[] = [];
  for (let i = 0; i < pts; i++) {
    const ang = (i / pts) * Math.PI * 2;
    const lobe =
      1.0 +
      0.24 * Math.sin(ang * 2 + seed) +
      0.16 * Math.cos(ang * 3 - seed * 1.7) +
      (hashCoord3(Math.cos(ang), 0, Math.sin(ang), seed) - 0.5) * 0.18;
    ring.push(new THREE.Vector2(Math.cos(ang) * rx * lobe, Math.sin(ang) * rz * lobe));
  }
  const positions: number[] = [];
  for (let i = 0; i < pts; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % pts];
    positions.push(0, 0, 0, b.x, 0, b.y, a.x, 0, a.y);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function samplePolygonRadius(polyPts: THREE.Vector2[], angle: number): number {
  const n = polyPts.length;
  const twoPi = Math.PI * 2;
  const norm = ((angle % twoPi) + twoPi) % twoPi;
  const step = twoPi / n;
  const idxF = norm / step;
  const i0 = Math.floor(idxF) % n;
  const i1 = (i0 + 1) % n;
  const t = idxF - Math.floor(idxF);
  const p0 = polyPts[i0];
  const p1 = polyPts[i1];
  const x = p0.x + (p1.x - p0.x) * t;
  const z = p0.y + (p1.y - p0.y) * t;
  return Math.hypot(x, z);
}

function buildRoadSampleTable(): { x: number; z: number }[] {
  const pts: { x: number; z: number }[] = [];
  for (const dir of DIRECTIONS) {
    for (let i = 0; i <= 36; i++) {
      const { pos } = sampleCenterlineAt(dir, i / 36);
      pts.push(pos);
    }
  }
  return pts;
}

function minDistanceToRoadSamples(
  x: number,
  z: number,
  samples: { x: number; z: number }[]
): number {
  let minD = Infinity;
  for (const s of samples) {
    const d = Math.hypot(x - s.x, z - s.z);
    if (d < minD) minD = d;
  }
  return minD;
}

function buildTerrainPlateauGeometry(
  polyPts: THREE.Vector2[],
  roadSamples: { x: number; z: number }[],
  seed: number
): THREE.BufferGeometry {
  const rings = 12;
  const segs = 36;
  const flatRadius = DERIVED_MAP.wallDistance + 4.4; // flat in castle + gate forecourts
  const grid: THREE.Vector3[][] = [];

  for (let rIdx = 0; rIdx <= rings; rIdx++) {
    const tR = rIdx / rings;
    const ringPts: THREE.Vector3[] = [];
    for (let sIdx = 0; sIdx < segs; sIdx++) {
      const angle = (sIdx / segs) * Math.PI * 2;
      const rimR = samplePolygonRadius(polyPts, angle);
      const r = tR * rimR;
      const x = Math.cos(angle) * r;
      const z = Math.sin(angle) * r;

      let y = 0;
      if (rIdx > 0 && rIdx < rings && r > flatRadius) {
        const roadDist = minDistanceToRoadSamples(x, z, roadSamples);
        const roadMask = THREE.MathUtils.clamp((roadDist - 2.6) / 2.8, 0, 1);
        const innerMask = THREE.MathUtils.clamp((r - flatRadius) / 3.2, 0, 1);
        const rimMask = THREE.MathUtils.clamp((rimR - r) / 2.8, 0, 1);
        const mask = roadMask * innerMask * rimMask;

        const undulation =
          0.32 * (0.5 + 0.5 * Math.sin(x * 0.22 + z * 0.18)) +
          0.15 * Math.cos(x * 0.4 - z * 0.34);
        const microJitter = (hashCoord3(x, 0, z, seed + 77) - 0.5) * 0.28;
        y = Math.max(0, (undulation + microJitter) * mask);
      }

      ringPts.push(new THREE.Vector3(x, y, z));
    }
    grid.push(ringPts);
  }

  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    if (ny >= 0) {
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    } else {
      positions.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
    }
  };

  const center = new THREE.Vector3(0, 0, 0);
  for (let s = 0; s < segs; s++) {
    const next = (s + 1) % segs;
    pushTri(center, grid[1][next], grid[1][s]);
  }

  for (let r = 1; r < rings; r++) {
    for (let s = 0; s < segs; s++) {
      const next = (s + 1) % segs;
      const a = grid[r][s];
      const b = grid[r][next];
      const c = grid[r + 1][next];
      const d = grid[r + 1][s];
      pushTri(a, c, b);
      pushTri(a, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * [3] Constant-width (3.2u) curved dirt road ribbon sampled 52 times,
 * extending past the island outer rim (spawnDistance + 4.8) seamlessly into
 * a semicircular dirt forecourt right outside each castle gate.
 */
function buildCurvedRoadRibbon(
  dir: Direction,
  polyPts: THREE.Vector2[]
): THREE.BufferGeometry {
  const sampleCount = 52;
  const baseHalfW = DERIVED_MAP.visualRoadWidth * 0.5; // 1.6 -> width 3.2
  const forecourtRadius = DERIVED_MAP.forecourtRadius; // 4.2
  const roadY = 0.03;

  const spine: { pos: THREE.Vector2; tangent: THREE.Vector2; halfW: number }[] = [];

  // Extend road cleanly right to the island outer cliff edge (never floating or cut short)
  const startSample = sampleCenterlineAt(dir, 0);
  const startR = Math.hypot(startSample.pos.x, startSample.pos.z);
  const rimAngle = Math.atan2(startSample.pos.z, startSample.pos.x);
  const rimR = samplePolygonRadius(polyPts, rimAngle) - 0.12;
  const extDist = Math.max(0.5, rimR - startR);
  spine.push({
    pos: new THREE.Vector2(
      startSample.pos.x - startSample.tangent.x * extDist,
      startSample.pos.z - startSample.tangent.z * extDist
    ),
    tangent: new THREE.Vector2(startSample.tangent.x, startSample.tangent.z),
    halfW: baseHalfW,
  });

  for (let i = 0; i <= sampleCount; i++) {
    const t = i / sampleCount;
    const { pos, tangent } = sampleCenterlineAt(dir, t);
    let halfW = baseHalfW;
    if (t >= 0.84) {
      const s = (t - 0.84) / 0.16;
      halfW = baseHalfW + (forecourtRadius - baseHalfW) * Math.sin(s * Math.PI * 0.5);
    }
    spine.push({
      pos: new THREE.Vector2(pos.x, pos.z),
      tangent: new THREE.Vector2(tangent.x, tangent.z),
      halfW,
    });
  }

  const leftPts: THREE.Vector3[] = [];
  const rightPts: THREE.Vector3[] = [];
  for (const pt of spine) {
    const rx = -pt.tangent.y;
    const rz = pt.tangent.x;
    leftPts.push(new THREE.Vector3(pt.pos.x - rx * pt.halfW, roadY, pt.pos.y - rz * pt.halfW));
    rightPts.push(new THREE.Vector3(pt.pos.x + rx * pt.halfW, roadY, pt.pos.y + rz * pt.halfW));
  }

  const positions: number[] = [];
  const pushTri = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    if (ny >= 0) {
      positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    } else {
      positions.push(a.x, a.y, a.z, c.x, c.y, c.z, b.x, b.y, b.z);
    }
  };

  for (let i = 0; i < spine.length - 1; i++) {
    pushTri(leftPts[i], rightPts[i + 1], leftPts[i + 1]);
    pushTri(leftPts[i], rightPts[i], rightPts[i + 1]);
  }

  const gatePt = spine[spine.length - 1];
  const centerVec = new THREE.Vector3(gatePt.pos.x, roadY, gatePt.pos.y);
  const rx = -gatePt.tangent.y;
  const rz = gatePt.tangent.x;
  const tx = gatePt.tangent.x;
  const tz = gatePt.tangent.y;
  const arcSegs = 14;
  for (let i = 0; i < arcSegs; i++) {
    const a0 = -Math.PI * 0.5 + (i / arcSegs) * Math.PI;
    const a1 = -Math.PI * 0.5 + ((i + 1) / arcSegs) * Math.PI;
    const p0 = new THREE.Vector3(
      centerVec.x + (rx * Math.sin(a0) - tx * Math.cos(a0) * 0.55) * forecourtRadius,
      roadY,
      centerVec.z + (rz * Math.sin(a0) - tz * Math.cos(a0) * 0.55) * forecourtRadius
    );
    const p1 = new THREE.Vector3(
      centerVec.x + (rx * Math.sin(a1) - tx * Math.cos(a1) * 0.55) * forecourtRadius,
      roadY,
      centerVec.z + (rz * Math.sin(a1) - tz * Math.cos(a1) * 0.55) * forecourtRadius
    );
    pushTri(centerVec, p0, p1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function buildSpikyRockSpire(
  radiusXZ: number,
  height: number,
  seed: number
): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1.0, 1);
  const nonIdx = base.index ? base.toNonIndexed() : base.clone();
  base.dispose();
  if (nonIdx.attributes.uv) nonIdx.deleteAttribute('uv');

  const pos = nonIdx.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);

    const h1 = hashCoord3(vx, vy, vz, seed);
    const h2 = hashCoord3(vx, vy, vz, seed + 313);
    const h3 = hashCoord3(vx, vy, vz, seed + 719);

    const yNorm = (vy + 1) * 0.5;
    const radialTaper = yNorm > 0.55 ? 1.0 - (yNorm - 0.55) * 0.72 : 1.08 - yNorm * 0.12;
    const radialJitter = 0.78 + h1 * 0.44;
    const heightJitter = 0.85 + h2 * 0.35;

    const nx = vx * radiusXZ * radialTaper * radialJitter + (h3 - 0.5) * radiusXZ * 0.22;
    const ny = Math.max(-0.25, yNorm * height * heightJitter - 0.22);
    const nz = vz * radiusXZ * radialTaper * radialJitter + (h1 - 0.5) * radiusXZ * 0.22;

    pos.setXYZ(i, nx, ny, nz);
  }

  nonIdx.computeVertexNormals();
  return nonIdx;
}

export function buildIslandDiorama(
  team: TeamId,
  mats: PaletteMaterials
): IslandVisualRefs {
  const root = new THREE.Group();
  root.name = `island-${team}`;
  const disposables: THREE.BufferGeometry[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };

  // Same deterministic seed for BOTH islands (identical terrain/rocks/trees)
  const rng = createSeededRng(MAP.island.seed);

  const teamPrimary = team === 'blue' ? mats.teamBlue : mats.teamRed;
  const teamAccent = team === 'blue' ? mats.teamBlueAccent : mats.teamRedAccent;

  // 1. Irregular 18-gon Island + Low Hills + 3-Tier Brown Cliffs (height 5.6, #8A5A3A -> #6E4630 -> #5A3A2E)
  const sides = MAP.island.polygonSides;
  const polyPts: THREE.Vector2[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    const cardinalBoost =
      Math.pow(Math.max(Math.abs(Math.cos(angle)), Math.abs(Math.sin(angle))), 6) * 1.1;
    const r = ISLAND_RADIUS + cardinalBoost + (rng() - 0.5) * 2.4;
    polyPts.push(new THREE.Vector2(Math.cos(angle) * r, Math.sin(angle) * r));
  }

  const roadSamples = buildRoadSampleTable();
  const terrainGeo = trackGeo(
    buildTerrainPlateauGeometry(polyPts, roadSamples, MAP.island.seed)
  );
  const grassMesh = new THREE.Mesh(terrainGeo, mats.ground);
  grassMesh.receiveShadow = true;
  grassMesh.castShadow = false;
  root.add(grassMesh);

  // 3-tier steep brown cliffs (no top cap so teal top is never covered; slopes > 46° pitch so all 3 tiers show!)
  const cliff1Geo = trackGeo(
    buildPolygonSlabGeometry(polyPts, 0.0, -2.8, 1.0, 0.985, false)
  );
  const cliff1Mesh = new THREE.Mesh(cliff1Geo, mats.cliffLayer1);
  cliff1Mesh.castShadow = true;
  cliff1Mesh.receiveShadow = true;
  root.add(cliff1Mesh);

  const cliff2Geo = trackGeo(
    buildPolygonSlabGeometry(polyPts, -2.8, -5.8, 0.985, 0.955, false)
  );
  const cliff2Mesh = new THREE.Mesh(cliff2Geo, mats.cliffLayer2);
  cliff2Mesh.castShadow = true;
  cliff2Mesh.receiveShadow = true;
  root.add(cliff2Mesh);

  const tmpMat = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpEuler = new THREE.Euler();
  const tmpScale = new THREE.Vector3();

  const cliff3Bucket: THREE.BufferGeometry[] = [
    prepForMerge(
      buildPolygonSlabGeometry(polyPts, -5.8, -9.0, 0.955, 0.9, false)
    ),
  ];
  const satRockTemplate = new THREE.DodecahedronGeometry(2.1, 0);
  const satCoords: [number, number, number, number][] = [
    [-25.5, -7.2, 31.0, 1.15],
    [26.2, -7.4, 30.5, 1.05],
    [4.0, -7.5, 39.2, 1.0],
    [-33.0, -7.2, -22.5, 0.95],
  ];
  for (const [sx, sy, sz, sc] of satCoords) {
    tmpPos.set(sx, sy, sz);
    tmpEuler.set(sx * 0.2, sz * 0.15, 0.35);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.setScalar(sc);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    cliff3Bucket.push(prepForMerge(satRockTemplate, tmpMat));
  }
  satRockTemplate.dispose();

  const cliff3Mesh = new THREE.Mesh(
    mergeBucket(cliff3Bucket, disposables),
    mats.cliffLayer3
  );
  cliff3Mesh.castShadow = true;
  cliff3Mesh.receiveShadow = true;
  root.add(cliff3Mesh);

  const ENV_SCALE = ISLAND_RADIUS / 32.54;

  // [3] Irregular Organic Teal Turf Blotches (NO hexagons, ±8% tone, height 0.01)
  const patchABucket: THREE.BufferGeometry[] = [];
  const patchBBucket: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 20; i++) {
    const angle = rng() * Math.PI * 2;
    const dist = (12.0 + rng() * 15.0) * ENV_SCALE;
    const px = Math.cos(angle) * dist;
    const pz = Math.sin(angle) * dist;
    if (minDistanceToRoadSamples(px, pz, roadSamples) < 3.4) continue;
    const rx = (2.6 + rng() * 2.5) * ENV_SCALE;
    const rz = (2.1 + rng() * 2.2) * ENV_SCALE;
    const blotch = buildOrganicBlotchGeometry(rx, rz, 500 + i * 31);
    tmpPos.set(px, 0.01, pz);
    tmpEuler.set(0, rng() * Math.PI * 2, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(1, 1, 1);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    blotch.applyMatrix4(tmpMat);
    if (i % 2 === 0) {
      patchABucket.push(blotch);
    } else {
      patchBBucket.push(blotch);
    }
  }
  if (patchABucket.length > 0) {
    const mA = new THREE.Mesh(mergeBucket(patchABucket, disposables), mats.groundPatchA);
    mA.receiveShadow = true;
    root.add(mA);
  }
  if (patchBBucket.length > 0) {
    const mB = new THREE.Mesh(mergeBucket(patchBBucket, disposables), mats.groundPatchB);
    mB.receiveShadow = true;
    root.add(mB);
  }

  // 2. [3] Curved Constant-Width (3.2u) Dirt Roads + Semicircular Gate Forecourts (y = 0.03)
  const roadBucket: THREE.BufferGeometry[] = [];
  for (const dir of DIRECTIONS) {
    roadBucket.push(prepForMerge(buildCurvedRoadRibbon(dir, polyPts)));
  }
  const roadMesh = new THREE.Mesh(mergeBucket(roadBucket, disposables), mats.road);
  roadMesh.receiveShadow = true;
  roadMesh.castShadow = false;
  root.add(roadMesh);

  // 3. [2] Spiky Multi-Spire Cream Rock Massifs (identical seed on both islands)
  const rockLightBucket: THREE.BufferGeometry[] = [];
  const rockWarmBucket: THREE.BufferGeometry[] = [];
  let rockSeedCounter = 100;

  const addSpireMassif = (
    cx: number,
    cz: number,
    spires: [number, number, number, number, number, number][]
  ) => {
    spires.forEach(([ox, oz, rad, ht, tx, tz], idx) => {
      rockSeedCounter += 17;
      const spire = buildSpikyRockSpire(rad, ht, rockSeedCounter);
      tmpPos.set(cx + ox, 0, cz + oz);
      tmpEuler.set(tx, rng() * Math.PI * 2, tz);
      tmpQuat.setFromEuler(tmpEuler);
      tmpScale.set(1, 1, 1);
      tmpMat.compose(tmpPos, tmpQuat, tmpScale);
      spire.applyMatrix4(tmpMat);
      if (idx % 3 === 1) {
        rockWarmBucket.push(spire);
      } else {
        rockLightBucket.push(spire);
      }
    });
  };

  // 4 Diagonal Corner Mountain Massifs pushed cleanly out around larger castle
  const cornerConfigs: [number, number][] = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  cornerConfigs.forEach(([sx, sz], cIdx) => {
    const hBoost = cIdx === 0 ? 1.15 : cIdx === 1 ? 0.98 : cIdx === 2 ? 1.08 : 0.94;
    addSpireMassif(sx * 22.4 * ENV_SCALE, sz * 22.2 * ENV_SCALE, [
      [0.0, 0.0, 3.0, 8.0 * hBoost, 0.08 * sz, -0.08 * sx],
      [-1.9 * sx, 1.5 * sz, 2.5, 5.7 * hBoost, -0.1, 0.12 * sx],
      [1.8 * sx, -2.0 * sz, 2.3, 5.1 * hBoost, 0.12 * sz, -0.05],
      [-2.9 * sx, -1.3 * sz, 2.0, 3.8 * hBoost, -0.14 * sz, 0.14 * sx],
      [1.3 * sx, 2.4 * sz, 1.8, 3.3 * hBoost, 0.15, 0.08],
      [-0.8 * sx, -3.2 * sz, 1.6, 2.6 * hBoost, -0.08, -0.15],
    ]);
  });

  // North Landmark: Twin Spiky Cliff Gate flanking North curved road
  addSpireMassif(-8.4 * ENV_SCALE, -22.5 * ENV_SCALE, [
    [0.0, 0.0, 2.2, 6.4, 0.08, 0.12],
    [-1.5, -1.0, 1.9, 4.5, -0.1, 0.06],
    [1.1, 1.2, 1.5, 3.1, 0.14, -0.1],
    [-0.5, 1.5, 1.25, 2.5, -0.06, 0.14],
  ]);
  addSpireMassif(8.4 * ENV_SCALE, -21.8 * ENV_SCALE, [
    [0.0, 0.0, 2.3, 6.8, -0.07, -0.1],
    [1.5, -1.1, 1.8, 4.7, 0.1, -0.06],
    [-1.2, 1.2, 1.5, 3.2, -0.12, 0.12],
    [0.4, 1.5, 1.25, 2.4, 0.08, -0.14],
  ]);

  // West Ruin Crags
  addSpireMassif(-21.8 * ENV_SCALE, -9.2 * ENV_SCALE, [
    [0.0, 0.0, 1.35, 2.7, 0.12, 0.18],
    [1.1, 0.5, 1.0, 1.7, -0.14, 0.08],
  ]);
  addSpireMassif(-22.2 * ENV_SCALE, 9.0 * ENV_SCALE, [
    [0.0, 0.0, 1.45, 2.9, -0.1, -0.15],
    [-1.0, -0.7, 0.95, 1.8, 0.15, -0.08],
  ]);

  const rockLightMesh = new THREE.Mesh(
    mergeBucket(rockLightBucket, disposables),
    mats.rockLight
  );
  rockLightMesh.castShadow = true;
  rockLightMesh.receiveShadow = true;
  root.add(rockLightMesh);

  if (rockWarmBucket.length > 0) {
    const rockWarmMesh = new THREE.Mesh(
      mergeBucket(rockWarmBucket, disposables),
      mats.rockWarm
    );
    rockWarmMesh.castShadow = true;
    rockWarmMesh.receiveShadow = true;
    root.add(rockWarmMesh);
  }

  // 4. Directional Landmarks: Windmills + Farm Planks (South) & Ruin Columns (West)
  const woodBucket: THREE.BufferGeometry[] = [];
  const wallPropBucket: THREE.BufferGeometry[] = [];
  const boxTemplate = new THREE.BoxGeometry(1, 1, 1);
  const coneTemplate = new THREE.ConeGeometry(1, 1, 5);
  const cylTemplate = new THREE.CylinderGeometry(0.85, 1.0, 1, 6);

  const pushBox = (
    bucket: THREE.BufferGeometry[],
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    tmpPos.set(x, y, z);
    tmpEuler.set(rx, ry, rz);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(sx, sy, sz);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    bucket.push(prepForMerge(boxTemplate, tmpMat));
  };

  const pushCone = (
    bucket: THREE.BufferGeometry[],
    x: number,
    y: number,
    z: number,
    r: number,
    h: number,
    ry = 0
  ) => {
    tmpPos.set(x, y + h * 0.5, z);
    tmpEuler.set(0, ry, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(r, h, r * 0.92);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    bucket.push(prepForMerge(coneTemplate, tmpMat));
  };

  const windmillBlades: THREE.Mesh[] = [];
  const windmillSpots: [number, number, number][] = [
    [-9.6 * ENV_SCALE, 22.0 * ENV_SCALE, 0.45],
    [9.9 * ENV_SCALE, 21.4 * ENV_SCALE, -0.5],
  ];
  const bladeVert = new THREE.BoxGeometry(0.18, 2.2, 0.06);
  const bladeHoriz = new THREE.BoxGeometry(2.2, 0.18, 0.06);
  const crossBladeGeo = mergeBucket(
    [prepForMerge(bladeVert), prepForMerge(bladeHoriz)],
    disposables
  );
  bladeVert.dispose();
  bladeHoriz.dispose();

  for (const [wx, wz, wRot] of windmillSpots) {
    tmpPos.set(wx, 1.1, wz);
    tmpEuler.set(0, wRot, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(1.2, 2.2, 1.2);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    wallPropBucket.push(prepForMerge(cylTemplate, tmpMat));

    pushCone(woodBucket, wx, 2.1, wz, 1.0, 0.95, wRot);

    for (const [ox, oz] of [
      [-2.4, 1.1],
      [2.3, -1.3],
    ]) {
      for (let p = -2; p <= 2; p++) {
        pushBox(
          woodBucket,
          wx + ox,
          0.06,
          wz + oz + p * 0.36,
          2.0,
          0.1,
          0.22,
          0,
          wRot * 0.3,
          0
        );
      }
    }

    const sailsMesh = new THREE.Mesh(crossBladeGeo, mats.wood);
    sailsMesh.position.set(wx + Math.sin(wRot) * 0.88, 1.72, wz + Math.cos(wRot) * 0.88);
    sailsMesh.rotation.y = wRot;
    sailsMesh.castShadow = true;
    sailsMesh.receiveShadow = true;
    root.add(sailsMesh);
    windmillBlades.push(sailsMesh);
  }

  const ruinSpecs: [number, number, number, number, number, number][] = [
    [-19.2 * ENV_SCALE, -7.2 * ENV_SCALE, 0.82, 2.6, 0.08, 0.14],
    [-17.4 * ENV_SCALE, -6.9 * ENV_SCALE, 0.7, 1.8, -0.15, 0.06],
    [-20.1 * ENV_SCALE, 7.1 * ENV_SCALE, 0.85, 2.8, -0.06, -0.16],
    [-18.0 * ENV_SCALE, 7.6 * ENV_SCALE, 0.68, 1.5, 0.22, 0.1],
  ];
  for (const [rx, rz, rad, ht, tiltX, tiltZ] of ruinSpecs) {
    tmpPos.set(rx, ht * 0.48, rz);
    tmpEuler.set(tiltX, rng() * 2, tiltZ);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(rad, ht, rad);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    wallPropBucket.push(prepForMerge(cylTemplate, tmpMat));
  }

  boxTemplate.dispose();
  coneTemplate.dispose();
  cylTemplate.dispose();

  if (woodBucket.length > 0) {
    const woodPropsMesh = new THREE.Mesh(mergeBucket(woodBucket, disposables), mats.wood);
    woodPropsMesh.castShadow = true;
    woodPropsMesh.receiveShadow = true;
    root.add(woodPropsMesh);
  }
  if (wallPropBucket.length > 0) {
    const wallPropsMesh = new THREE.Mesh(
      mergeBucket(wallPropBucket, disposables),
      mats.buildingWall
    );
    wallPropsMesh.castShadow = true;
    wallPropsMesh.receiveShadow = true;
    root.add(wallPropsMesh);
  }

  // 5. Pine Groves (~70-85 trees per island, strictly outside larger castle & curved roads)
  const treeTransforms: [number, number, number][] = [];
  const minTreeCastleDist = DERIVED_MAP.wallDistance + 4.8; // ~14.24 at 1.6
  const tryPushTree = (x: number, z: number, sc: number) => {
    const r = Math.hypot(x, z);
    if (r < minTreeCastleDist || r > ISLAND_RADIUS - 2.0) return;
    if (minDistanceToRoadSamples(x, z, roadSamples) < 2.95) return;
    if (
      Math.hypot(x + 9.6 * ENV_SCALE, z - 22.0 * ENV_SCALE) < 4.6 ||
      Math.hypot(x - 9.9 * ENV_SCALE, z - 21.4 * ENV_SCALE) < 4.6
    ) {
      return;
    }
    for (const [sx, sz] of cornerConfigs) {
      if (Math.hypot(x - sx * 22.4 * ENV_SCALE, z - sz * 22.2 * ENV_SCALE) < 4.6) return;
    }
    if (
      Math.hypot(x + 8.4 * ENV_SCALE, z + 22.5 * ENV_SCALE) < 3.6 ||
      Math.hypot(x - 8.4 * ENV_SCALE, z + 21.8 * ENV_SCALE) < 3.6
    ) {
      return;
    }
    for (const [ex, ez] of treeTransforms) {
      if (Math.hypot(x - ex, z - ez) < 1.38) return;
    }
    treeTransforms.push([x, z, sc]);
  };

  const groveCenters: [number, number, number, number][] = [
    [20.2 * ENV_SCALE, -9.2 * ENV_SCALE, 4.8 * ENV_SCALE, 16],
    [20.5 * ENV_SCALE, 9.4 * ENV_SCALE, 4.8 * ENV_SCALE, 16],
    [-16.8 * ENV_SCALE, -16.2 * ENV_SCALE, 4.2 * ENV_SCALE, 10],
    [16.8 * ENV_SCALE, -16.2 * ENV_SCALE, 4.2 * ENV_SCALE, 10],
    [-16.8 * ENV_SCALE, 16.2 * ENV_SCALE, 4.2 * ENV_SCALE, 10],
    [16.8 * ENV_SCALE, 16.2 * ENV_SCALE, 4.2 * ENV_SCALE, 10],
    [-17.2 * ENV_SCALE, -11.4 * ENV_SCALE, 3.5 * ENV_SCALE, 6],
    [-17.0 * ENV_SCALE, 11.6 * ENV_SCALE, 3.5 * ENV_SCALE, 6],
    [-5.8 * ENV_SCALE, 17.5 * ENV_SCALE, 3.2 * ENV_SCALE, 5],
    [6.0 * ENV_SCALE, 17.8 * ENV_SCALE, 3.2 * ENV_SCALE, 5],
  ];

  for (const [gx, gz, spread, attempts] of groveCenters) {
    let placed = 0;
    for (let a = 0; a < attempts * 4 && placed < attempts; a++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * spread;
      const tx = gx + Math.cos(ang) * rad;
      const tz = gz + Math.sin(ang) * rad;
      const sc = 0.88 + rng() * 0.54;
      const before = treeTransforms.length;
      tryPushTree(tx, tz, sc);
      if (treeTransforms.length > before) placed++;
    }
  }

  const tTrunkGeo = trackGeo(new THREE.CylinderGeometry(0.13, 0.2, 0.72, 5));
  tTrunkGeo.translate(0, 0.36, 0);
  const tLowerGeo = trackGeo(new THREE.ConeGeometry(0.8, 1.7, 6));
  tLowerGeo.translate(0, 1.35, 0);
  const tUpperGeo = trackGeo(new THREE.ConeGeometry(0.56, 1.3, 6));
  tUpperGeo.translate(0, 2.15, 0);

  const trunksInst = new THREE.InstancedMesh(tTrunkGeo, mats.wood, treeTransforms.length);
  const lowerInst = new THREE.InstancedMesh(tLowerGeo, mats.treeDark, treeTransforms.length);
  const upperInst = new THREE.InstancedMesh(tUpperGeo, mats.treeLight, treeTransforms.length);
  trunksInst.castShadow = true;
  trunksInst.receiveShadow = true;
  lowerInst.castShadow = true;
  lowerInst.receiveShadow = true;
  upperInst.castShadow = true;
  upperInst.receiveShadow = true;

  const dummy = new THREE.Object3D();
  treeTransforms.forEach(([tx, tz, sc], i) => {
    dummy.position.set(tx, 0, tz);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    trunksInst.setMatrixAt(i, dummy.matrix);
    lowerInst.setMatrixAt(i, dummy.matrix);
    upperInst.setMatrixAt(i, dummy.matrix);
  });
  trunksInst.instanceMatrix.needsUpdate = true;
  lowerInst.instanceMatrix.needsUpdate = true;
  upperInst.instanceMatrix.needsUpdate = true;
  trunksInst.computeBoundingSphere();
  lowerInst.computeBoundingSphere();
  upperInst.computeBoundingSphere();
  root.add(trunksInst);
  root.add(lowerInst);
  root.add(upperInst);

  // 6. Courtyard Floor, 6.6m Cruciform Two-Tone Flagstone Paving, Low Keep Plinth & Sparse Props
  const courtyardSize = WALL_DISTANCE * 2 - 1.0; // 36.76 inner square flush with wall inner face (18.38)
  const courtyardBaseGeo = trackGeo(new THREE.BoxGeometry(courtyardSize, 0.08, courtyardSize));
  const courtyardBaseMesh = new THREE.Mesh(courtyardBaseGeo, mats.courtyardPadIdle);
  courtyardBaseMesh.position.y = 0.03;
  courtyardBaseMesh.receiveShadow = true;
  root.add(courtyardBaseMesh);

  const paverUnit = new THREE.BoxGeometry(1, 1, 1);
  const paverLightBucket: THREE.BufferGeometry[] = [];
  const paverWarmBucket: THREE.BufferGeometry[] = [];

  const pushPaverBox = (
    bucket: THREE.BufferGeometry[],
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number
  ) => {
    tmpPos.set(x, y, z);
    tmpEuler.set(0, 0, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(sx, sy, sz);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    bucket.push(prepForMerge(paverUnit, tmpMat));
  };

  // Cruciform two-tone flagstone arms (6.6m inside courtyard, extending cleanly through 3.58m gate at 18.88m)
  const colCenters = [-2.2, 0.0, 2.2];
  for (const dirSign of [-1, 1]) {
    // N/S arm flagstones
    for (let step = 0; step < 7; step++) {
      const cz = dirSign * (5.8 + step * 2.18);
      const cols = step >= 6 ? [0.0] : colCenters;
      for (let c = 0; c < cols.length; c++) {
        const cx = cols[c];
        const h = 0.06 + ((step + c) % 3) * 0.015;
        const target = (step + c) % 2 === 0 ? paverLightBucket : paverWarmBucket;
        pushPaverBox(target, cx, 0.07 + h * 0.5, cz, step >= 6 ? 2.6 : 2.02, h, 2.04);
      }
    }
    // E/W arm flagstones
    for (let step = 0; step < 7; step++) {
      const cx = dirSign * (5.8 + step * 2.18);
      const cols = step >= 6 ? [0.0] : colCenters;
      for (let c = 0; c < cols.length; c++) {
        const cz = cols[c];
        const h = 0.06 + ((step + c + 1) % 3) * 0.015;
        const target = (step + c) % 2 === 1 ? paverLightBucket : paverWarmBucket;
        pushPaverBox(target, cx, 0.07 + h * 0.5, cz, 2.04, h, step >= 6 ? 2.6 : 2.02);
      }
    }
  }
  paverUnit.dispose();

  const paverLightMesh = new THREE.Mesh(
    mergeBucket(paverLightBucket, disposables),
    mats.courtyardFloor
  );
  paverLightMesh.receiveShadow = true;
  root.add(paverLightMesh);

  const paverWarmMesh = new THREE.Mesh(
    mergeBucket(paverWarmBucket, disposables),
    mats.rockLight
  );
  paverWarmMesh.receiveShadow = true;
  root.add(paverWarmMesh);

  // Sparse Courtyard Props strictly outside the 6.6m crossroad (well, barrels, 4 corner lanterns)
  const propStoneBucket: THREE.BufferGeometry[] = [];
  const propWoodBucket: THREE.BufferGeometry[] = [];
  const propFlameBucket: THREE.BufferGeometry[] = [];
  const pCyl = new THREE.CylinderGeometry(1, 1, 1, 7);
  const pBox = new THREE.BoxGeometry(1, 1, 1);
  const pOct = new THREE.OctahedronGeometry(0.24, 0);

  // Stone well in NW inner corner near keep plinth
  tmpMat.compose(
    new THREE.Vector3(-5.6, 0.36, -5.6),
    new THREE.Quaternion(),
    new THREE.Vector3(0.85, 0.62, 0.85)
  );
  propStoneBucket.push(prepForMerge(pCyl, tmpMat));
  tmpMat.compose(
    new THREE.Vector3(-5.6, 1.35, -5.6),
    new THREE.Quaternion(),
    new THREE.Vector3(1.15, 0.16, 0.9)
  );
  propWoodBucket.push(prepForMerge(pBox, tmpMat));
  for (const wxOff of [-0.55, 0.55]) {
    tmpMat.compose(
      new THREE.Vector3(-5.6 + wxOff, 0.95, -5.6),
      new THREE.Quaternion(),
      new THREE.Vector3(0.12, 0.85, 0.12)
    );
    propWoodBucket.push(prepForMerge(pBox, tmpMat));
  }

  // Barrels tucked near quadrant corners
  const barrelSpots: [number, number][] = [
    [5.6, -5.4],
    [6.3, -5.7],
    [-5.7, 5.8],
    [5.8, 5.7],
  ];
  for (const [bx, bz] of barrelSpots) {
    tmpMat.compose(
      new THREE.Vector3(bx, 0.34, bz),
      new THREE.Quaternion(),
      new THREE.Vector3(0.32, 0.56, 0.32)
    );
    propWoodBucket.push(prepForMerge(pCyl, tmpMat));
  }

  // 4 Lantern Posts at crossroad corners (outside 6.6m road, glowing warmly at night)
  for (const [lx, lz] of [
    [-4.1, -4.1],
    [4.1, -4.1],
    [-4.1, 4.1],
    [4.1, 4.1],
  ]) {
    tmpMat.compose(
      new THREE.Vector3(lx, 0.85, lz),
      new THREE.Quaternion(),
      new THREE.Vector3(0.16, 1.55, 0.16)
    );
    propWoodBucket.push(prepForMerge(pBox, tmpMat));
    tmpMat.compose(
      new THREE.Vector3(lx, 1.72, lz),
      new THREE.Quaternion(),
      new THREE.Vector3(1, 1.2, 1)
    );
    propFlameBucket.push(prepForMerge(pOct, tmpMat));
  }
  pCyl.dispose();
  pBox.dispose();
  pOct.dispose();

  const propStoneMesh = new THREE.Mesh(mergeBucket(propStoneBucket, disposables), mats.rockWarm);
  propStoneMesh.castShadow = true;
  propStoneMesh.receiveShadow = true;
  root.add(propStoneMesh);

  const propWoodMesh = new THREE.Mesh(mergeBucket(propWoodBucket, disposables), mats.wood);
  propWoodMesh.castShadow = true;
  propWoodMesh.receiveShadow = true;
  root.add(propWoodMesh);

  const propFlameMesh = new THREE.Mesh(mergeBucket(propFlameBucket, disposables), mats.torchFlame);
  root.add(propFlameMesh);

  // 7. Central Keep (~6m+ tall = 3x wall height): Low Stone Plinth + 3 Stepped Tiers + 4 Mini-Turrets + Conical Team Roof + Amber Windows
  const keepGroup = new THREE.Group();
  const keepStoneBucket: THREE.BufferGeometry[] = [];
  const keepTeamBucket: THREE.BufferGeometry[] = [];
  const keepAccentBucket: THREE.BufferGeometry[] = [];
  const keepBox = new THREE.BoxGeometry(1, 1, 1);
  const keepCone = new THREE.ConeGeometry(1, 1, 8);
  const keepTurretRoof = new THREE.ConeGeometry(1, 1, 4);

  const pushKeepBox = (
    bucket: THREE.BufferGeometry[],
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number
  ) => {
    tmpPos.set(x, y, z);
    tmpEuler.set(0, 0, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(sx, sy, sz);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    bucket.push(prepForMerge(keepBox, tmpMat));
  };

  // Distinct stepped stone plinth surrounding the keep (clearly separates from crossroad pavers)
  pushKeepBox(keepStoneBucket, 0, 0.24, 0, 9.6, 0.36, 9.6);
  pushKeepBox(keepStoneBucket, 0, 0.56, 0, 8.1, 0.32, 8.1);

  // 3 Stepped Keep Box Tiers (total stone/team box height up to y = 5.32m, roof peak ~7.35m)
  const kBaseY = 0.72;
  const t1H = 1.9;
  const t2H = 1.55;
  const t3H = 1.15;
  pushKeepBox(keepStoneBucket, 0, kBaseY + t1H * 0.5, 0, 6.8, t1H, 6.8);
  pushKeepBox(keepTeamBucket, 0, kBaseY + t1H + t2H * 0.5, 0, 5.0, t2H, 5.0);
  pushKeepBox(keepStoneBucket, 0, kBaseY + t1H + t2H + t3H * 0.5, 0, 3.4, t3H, 3.4);

  // 4 Small Corner Turrets with pyramid team roofs
  const turretOff = 3.15;
  const turretH = 4.05;
  for (const [tx, tz] of [
    [-turretOff, -turretOff],
    [turretOff, -turretOff],
    [turretOff, turretOff],
    [-turretOff, turretOff],
  ]) {
    pushKeepBox(keepStoneBucket, tx, kBaseY + turretH * 0.5, tz, 1.38, turretH, 1.38);
    tmpPos.set(tx, kBaseY + turretH + 0.62, tz);
    tmpEuler.set(0, Math.PI / 4, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(1.12, 1.24, 1.12);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    keepAccentBucket.push(prepForMerge(keepTurretRoof, tmpMat));
  }

  // Main Conical Keep Roof (Team Accent)
  const mainRoofBaseY = kBaseY + t1H + t2H + t3H; // 5.32
  const mainRoofH = 2.05;
  tmpPos.set(0, mainRoofBaseY + mainRoofH * 0.5, 0);
  tmpEuler.set(0, Math.PI / 8, 0);
  tmpQuat.setFromEuler(tmpEuler);
  tmpScale.set(2.68, mainRoofH, 2.68);
  tmpMat.compose(tmpPos, tmpQuat, tmpScale);
  keepAccentBucket.push(prepForMerge(keepCone, tmpMat));

  // Small Amber Windows (10 faces across Tier 1 & Tier 2)
  const winRaw = new THREE.BoxGeometry(0.48, 0.68, 0.1);
  const winBucket: THREE.BufferGeometry[] = [];
  const t1Face = 3.45;
  const t2Face = 2.55;
  const wy1 = kBaseY + t1H * 0.55;
  const wy2 = kBaseY + t1H + t2H * 0.52;
  const winSpecs: [number, number, number, number][] = [
    [-1.25, wy1, t1Face, 0],
    [1.25, wy1, t1Face, 0],
    [-1.25, wy1, -t1Face, 0],
    [1.25, wy1, -t1Face, 0],
    [t1Face, wy1, -1.1, Math.PI / 2],
    [t1Face, wy1, 1.1, Math.PI / 2],
    [-t1Face, wy1, -1.1, Math.PI / 2],
    [-t1Face, wy1, 1.1, Math.PI / 2],
    [0.0, wy2, t2Face, 0],
    [0.0, wy2, -t2Face, 0],
  ];
  for (const [wx, wy, wz, ry] of winSpecs) {
    tmpPos.set(wx, wy, wz);
    tmpEuler.set(0, ry, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(1, 1, 1);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    winBucket.push(prepForMerge(winRaw, tmpMat));
  }
  winRaw.dispose();
  keepBox.dispose();
  keepCone.dispose();
  keepTurretRoof.dispose();

  const keepStoneMesh = new THREE.Mesh(
    mergeBucket(keepStoneBucket, disposables),
    mats.buildingWall
  );
  keepStoneMesh.castShadow = true;
  keepStoneMesh.receiveShadow = true;
  keepGroup.add(keepStoneMesh);

  const keepTeamMesh = new THREE.Mesh(
    mergeBucket(keepTeamBucket, disposables),
    teamPrimary
  );
  keepTeamMesh.castShadow = true;
  keepTeamMesh.receiveShadow = true;
  keepGroup.add(keepTeamMesh);

  const keepAccentMesh = new THREE.Mesh(
    mergeBucket(keepAccentBucket, disposables),
    teamAccent
  );
  keepAccentMesh.castShadow = true;
  keepAccentMesh.receiveShadow = true;
  keepGroup.add(keepAccentMesh);

  const winMesh = new THREE.Mesh(mergeBucket(winBucket, disposables), mats.windowGlow);
  winMesh.receiveShadow = true;
  keepGroup.add(winMesh);

  const spireTopY = mainRoofBaseY + mainRoofH; // 7.37
  const poleGeo = trackGeo(new THREE.CylinderGeometry(0.07, 0.09, 1.85, 5));
  const pole = new THREE.Mesh(poleGeo, mats.wood);
  pole.position.set(0, spireTopY + 0.45, 0);
  pole.castShadow = true;
  keepGroup.add(pole);

  const flagBaseY = spireTopY + 1.05;
  const flagGeo = trackGeo(new THREE.BoxGeometry(1.35, 0.62, 0.08));
  flagGeo.translate(0.68, 0, 0);
  const flagMesh = new THREE.Mesh(flagGeo, teamAccent);
  flagMesh.position.set(0, flagBaseY, 0);
  flagMesh.castShadow = true;
  flagMesh.receiveShadow = true;
  keepGroup.add(flagMesh);
  root.add(keepGroup);

  // 8. Courtyard Production Slots (6 Quadrant Stone Plinths + 4 Prebuilt Model Types per Slot)
  const courtyardPadGeo = trackGeo(new THREE.BoxGeometry(3.2, 0.16, 3.2));
  const courtyardHitGeo = trackGeo(new THREE.BoxGeometry(3.4, 1.4, 3.4));
  const hitMat = new THREE.MeshLambertMaterial({ visible: false });
  const courtyardPadsInstanced = new THREE.InstancedMesh(
    courtyardPadGeo,
    mats.padInstanced,
    COURTYARD_COORDS.length
  );
  courtyardPadsInstanced.receiveShadow = true;
  courtyardPadsInstanced.castShadow = true;
  const padDummy = new THREE.Object3D();

  // Shared geometries for the 4 Courtyard Production Building Types
  const bBox = new THREE.BoxGeometry(1, 1, 1);
  const bCyl = new THREE.CylinderGeometry(0.88, 1.0, 1, 7);
  const bCone = new THREE.ConeGeometry(1, 1, 6);
  const bPrismRoof = new THREE.ConeGeometry(1, 1, 4);

  const buildModelGroup = (
    stoneGeos: THREE.BufferGeometry[],
    woodGeos: THREE.BufferGeometry[],
    teamGeos: THREE.BufferGeometry[],
    winGeos: THREE.BufferGeometry[]
  ): THREE.Group => {
    const g = new THREE.Group();
    if (stoneGeos.length > 0) {
      const m = new THREE.Mesh(mergeBucket(stoneGeos, disposables), mats.buildingWall);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    if (woodGeos.length > 0) {
      const m = new THREE.Mesh(mergeBucket(woodGeos, disposables), mats.wood);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    if (teamGeos.length > 0) {
      const m = new THREE.Mesh(mergeBucket(teamGeos, disposables), teamAccent);
      m.castShadow = true;
      m.receiveShadow = true;
      g.add(m);
    }
    if (winGeos.length > 0) {
      const m = new THREE.Mesh(mergeBucket(winGeos, disposables), mats.windowGlow);
      g.add(m);
    }
    return g;
  };

  const addScaled = (
    bucket: THREE.BufferGeometry[],
    tmpl: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    ry = 0
  ) => {
    tmpPos.set(x, y, z);
    tmpEuler.set(0, ry, 0);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(sx, sy, sz);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    bucket.push(prepForMerge(tmpl, tmpMat));
  };

  // Subtle corner frame brackets on empty courtyard plinths
  const markerFrameBucket: THREE.BufferGeometry[] = [];
  const courtyardSlots: CourtyardSlotVisual[] = [];

  COURTYARD_COORDS.forEach(([cx, cz], idx) => {
    padDummy.position.set(cx, 0.14, cz);
    padDummy.rotation.set(0, 0, 0);
    padDummy.scale.setScalar(1);
    padDummy.updateMatrix();
    courtyardPadsInstanced.setMatrixAt(idx, padDummy.matrix);
    courtyardPadsInstanced.setColorAt(idx, mats.rockLight.color);

    // Subtle inset stone border ticks on empty plinth
    for (const [ox, oz] of [
      [-1.32, -1.32],
      [1.32, -1.32],
      [-1.32, 1.32],
      [1.32, 1.32],
    ]) {
      addScaled(markerFrameBucket, bBox, cx + ox, 0.23, cz + oz, 0.36, 0.06, 0.36);
    }

    const hitProxy = new THREE.Mesh(courtyardHitGeo, hitMat);
    hitProxy.position.set(cx, 0.7, cz);
    hitProxy.layers.set(1);
    const selection: SlotSelection = { team, kind: 'COURTYARD_SLOT', index: idx };
    hitProxy.userData.selection = selection;
    root.add(hitProxy);

    const slotHolder = new THREE.Group();
    slotHolder.position.set(cx, 0.22, cz);

    // 1) barracks: Team-colored placeholder box + timber trim
    const barStone: THREE.BufferGeometry[] = [];
    const barWood: THREE.BufferGeometry[] = [];
    const barTeam: THREE.BufferGeometry[] = [];
    addScaled(barTeam, bBox, 0, 0.75, 0, 2.2, 1.5, 1.9);
    addScaled(barWood, bBox, 0, 1.65, 0, 2.35, 0.3, 2.05);
    addScaled(barStone, bBox, 0, 0.45, 0.98, 0.72, 0.9, 0.14);
    const barracksGroup = buildModelGroup(barStone, barWood, barTeam, []);
    barracksGroup.visible = false;

    // 2) researchLab: Sky-blue colored placeholder box
    const labGroup = new THREE.Group();
    const labBoxGeo = trackGeo(new THREE.BoxGeometry(1.9, 2.2, 1.9));
    const labMesh = new THREE.Mesh(labBoxGeo, mats.slotPadHover);
    labMesh.position.set(0, 1.1, 0);
    labMesh.castShadow = true;
    labMesh.receiveShadow = true;
    const labCapGeo = trackGeo(new THREE.BoxGeometry(1.1, 0.45, 1.1));
    const labCapMesh = new THREE.Mesh(labCapGeo, mats.windowGlow);
    labCapMesh.position.set(0, 2.42, 0);
    labCapMesh.castShadow = true;
    labGroup.add(labMesh, labCapMesh);
    labGroup.visible = false;

    // 3) repairCenter: Warm amber/wood placeholder box
    const repGroup = new THREE.Group();
    const repBoxGeo = trackGeo(new THREE.BoxGeometry(2.1, 1.35, 1.8));
    const repMesh = new THREE.Mesh(repBoxGeo, mats.torchFlame);
    repMesh.position.set(0, 0.68, 0);
    repMesh.castShadow = true;
    repMesh.receiveShadow = true;
    const repRoofGeo = trackGeo(new THREE.BoxGeometry(2.25, 0.32, 1.95));
    const repRoofMesh = new THREE.Mesh(repRoofGeo, mats.wood);
    repRoofMesh.position.set(0, 1.5, 0);
    repRoofMesh.castShadow = true;
    repGroup.add(repMesh, repRoofMesh);
    repGroup.visible = false;

    slotHolder.add(barracksGroup, labGroup, repGroup);
    root.add(slotHolder);

    courtyardSlots.push({
      models: {
        barracks: barracksGroup,
        researchLab: labGroup,
        repairCenter: repGroup,
      },
    });
  });

  bBox.dispose();
  bCyl.dispose();
  bCone.dispose();
  bPrismRoof.dispose();

  const markerFrameMesh = new THREE.Mesh(
    mergeBucket(markerFrameBucket, disposables),
    mats.rockWarm
  );
  markerFrameMesh.receiveShadow = true;
  root.add(markerFrameMesh);

  courtyardPadsInstanced.instanceMatrix.needsUpdate = true;
  if (courtyardPadsInstanced.instanceColor) {
    courtyardPadsInstanced.instanceColor.needsUpdate = true;
  }
  courtyardPadsInstanced.computeBoundingSphere();
  root.add(courtyardPadsInstanced);

  // 9. 8 Unique Perimeter Tower Slots: Corner Stone Watchtower Plinths (straddling wall corners) + Gatehouse Roof Pads
  const cornerBastionBucket: THREE.BufferGeometry[] = [];
  const cBox = new THREE.BoxGeometry(1, 1, 1);
  for (const idx of [0, 2, 4, 6]) {
    const [bx, bz] = TOWER_PAD_COORDS[idx];
    // Stepped stone watchtower bastion straddling the palisade wall corner (3.9m x 3.9m, height 2.15m)
    tmpMat.compose(
      new THREE.Vector3(bx, 0.95, bz),
      new THREE.Quaternion(),
      new THREE.Vector3(3.95, 1.9, 3.95)
    );
    cornerBastionBucket.push(prepForMerge(cBox, tmpMat));
    tmpMat.compose(
      new THREE.Vector3(bx, 2.02, bz),
      new THREE.Quaternion(),
      new THREE.Vector3(3.55, 0.28, 3.55)
    );
    cornerBastionBucket.push(prepForMerge(cBox, tmpMat));
  }
  cBox.dispose();

  const cornerBastionMesh = new THREE.Mesh(
    mergeBucket(cornerBastionBucket, disposables),
    mats.buildingWall
  );
  cornerBastionMesh.castShadow = true;
  cornerBastionMesh.receiveShadow = true;
  root.add(cornerBastionMesh);

  // Subtle flat stone pads (NO hex grey pads) on top of corners (y=2.22) and gatehouse roofs (y=2.74)
  const towerPadGeo = trackGeo(new THREE.BoxGeometry(2.3, 0.16, 2.3));
  const towerHitGeo = trackGeo(new THREE.BoxGeometry(3.2, 2.2, 3.2));
  const towerPadsInstanced = new THREE.InstancedMesh(
    towerPadGeo,
    mats.padInstanced,
    TOWER_PAD_COORDS.length
  );
  towerPadsInstanced.receiveShadow = true;
  towerPadsInstanced.castShadow = true;

  TOWER_PAD_COORDS.forEach(([px, pz], idx) => {
    const meta = TOWER_SLOTS_META[idx];
    const py = TOWER_PAD_HEIGHTS[idx];
    padDummy.position.set(px, py, pz);
    padDummy.rotation.set(0, 0, 0);
    padDummy.scale.set(meta.isCorner ? 1.18 : 0.96, 1.0, meta.isCorner ? 1.18 : 0.96);
    padDummy.updateMatrix();
    towerPadsInstanced.setMatrixAt(idx, padDummy.matrix);
    towerPadsInstanced.setColorAt(idx, mats.rockLight.color);

    const hitProxy = new THREE.Mesh(towerHitGeo, hitMat);
    hitProxy.position.set(px, py + 0.4, pz);
    hitProxy.layers.set(1);
    const selection: SlotSelection = {
      team,
      kind: 'TOWER_SLOT',
      index: idx,
    };
    hitProxy.userData.selection = selection;
    root.add(hitProxy);
  });
  towerPadsInstanced.instanceMatrix.needsUpdate = true;
  if (towerPadsInstanced.instanceColor) {
    towerPadsInstanced.instanceColor.needsUpdate = true;
  }
  towerPadsInstanced.computeBoundingSphere();
  root.add(towerPadsInstanced);

  // 10. Four Cardinal Timber Palisade Walls + Gatehouse (roof in team color + 1 flag) + 4 Structural Damage States
  const walls = {} as Record<Direction, WallVisualUnit>;
  const npcIncomingBeacons = {} as Record<Direction, THREE.Group>;
  const directionAnchors = {} as Record<Direction, THREE.Object3D>;

  const stakeShaft = new THREE.CylinderGeometry(0.46, 0.5, 1.62, 6);
  const stakeTip = new THREE.ConeGeometry(0.48, 0.52, 6);
  const beamRaw = new THREE.BoxGeometry(1, 1, 1);
  const gateRoofRaw = new THREE.ConeGeometry(1, 1, 4);

  const pushGeo = (
    bucket: THREE.BufferGeometry[],
    geo: THREE.BufferGeometry,
    x: number,
    y: number,
    z: number,
    sx: number,
    sy: number,
    sz: number,
    rx = 0,
    ry = 0,
    rz = 0
  ) => {
    tmpPos.set(x, y, z);
    tmpEuler.set(rx, ry, rz);
    tmpQuat.setFromEuler(tmpEuler);
    tmpScale.set(sx, sy, sz);
    tmpMat.compose(tmpPos, tmpQuat, tmpScale);
    bucket.push(prepForMerge(geo, tmpMat));
  };

  // Pre-merge shared wall stage geometries once per island
  const buildWallStageGeometry = (stage: WallDamageStage) => {
    const woodBucket: THREE.BufferGeometry[] = [];
    const stoneBucket: THREE.BufferGeometry[] = [];
    const roofBucket: THREE.BufferGeometry[] = [];

    // Palisade wings spanning from gatehouse (±2.75) directly to corner watchtower (±17.13)
    for (const sideSign of [-1, 1]) {
      const stakeCount = 12;
      for (let k = 0; k < stakeCount; k++) {
        const sx = sideSign * (3.05 + k * 1.28);
        const hVar = 0.94 + ((k * 7 + (sideSign > 0 ? 3 : 1)) % 5) * 0.04;

        // Missing stakes open up gaps in damaged/critical/breached states
        if (stage === 'damaged' && (k === 3 || k === 8)) continue;
        if (stage === 'critical' && (k === 1 || k === 3 || k === 5 || k === 8)) continue;
        if (stage === 'breached' && k < 6) {
          // Wide open breach around center so attackers visibly pass straight through!
          if (k % 2 === 0) {
            pushGeo(woodBucket, stakeShaft, sx, 0.14, 0.15, 0.85, 0.2, 0.85, 0.35, k, 0.5);
          }
          continue;
        }

        let tiltX = 0;
        let tiltZ = 0;
        let yScale = hVar;
        if (stage === 'damaged' && k % 3 === 1) {
          tiltX = (k % 2 === 0 ? 1 : -1) * 0.16;
          tiltZ = sideSign * 0.12;
        } else if (stage === 'critical') {
          tiltX = (k % 2 === 0 ? 1 : -1) * 0.34;
          tiltZ = sideSign * 0.24;
          yScale *= 0.82;
        } else if (stage === 'breached') {
          yScale = 0.32;
          tiltX = 0.28 * sideSign;
        }

        const shaftH = 1.62 * yScale;
        pushGeo(woodBucket, stakeShaft, sx, shaftH * 0.5, 0, 1, yScale, 1, tiltX, 0, tiltZ);
        if (stage !== 'breached') {
          pushGeo(
            woodBucket,
            stakeTip,
            sx - Math.sin(tiltZ) * shaftH * 0.5,
            shaftH + 0.22 * yScale,
            Math.sin(tiltX) * shaftH * 0.5,
            1,
            yScale,
            1,
            tiltX,
            0,
            tiltZ
          );
        }
      }

      // Thick support posts & horizontal cross-beams
      const postHeight = stage === 'breached' ? 0.55 : stage === 'critical' ? 1.75 : 2.22;
      for (const pxOffset of [6.4, 11.7, 16.1]) {
        if (stage === 'breached' && pxOffset < 10.0) continue;
        pushGeo(
          woodBucket,
          beamRaw,
          sideSign * pxOffset,
          postHeight * 0.5,
          0,
          0.74,
          postHeight,
          1.16,
          stage === 'critical' ? 0.18 : 0,
          0,
          stage === 'critical' ? sideSign * 0.14 : 0
        );
      }

      if (stage === 'intact' || stage === 'damaged') {
        pushGeo(woodBucket, beamRaw, sideSign * 9.9, 1.38, 0, 14.6, 0.26, 1.08);
      } else if (stage === 'critical') {
        pushGeo(woodBucket, beamRaw, sideSign * 11.4, 1.15, 0, 11.2, 0.22, 1.04, 0, 0, sideSign * 0.1);
      }
    }

    // Central Gatehouse (~3.55m clear gate opening between pillars at x = ±2.25)
    if (stage === 'breached') {
      // Collapsed gatehouse piers & low rubble flanking wide passable road gap
      pushGeo(stoneBucket, beamRaw, -2.35, 0.34, 0, 1.05, 0.68, 1.35, 0.1, 0.2, 0.18);
      pushGeo(stoneBucket, beamRaw, 2.35, 0.32, 0, 1.05, 0.64, 1.35, -0.1, -0.15, -0.2);
    } else {
      const pTilt = stage === 'critical' ? 0.12 : 0;
      pushGeo(stoneBucket, beamRaw, -2.28, 1.25, 0, 0.98, 2.5, 1.38, 0, 0, pTilt);
      pushGeo(stoneBucket, beamRaw, 2.28, 1.25, 0, 0.98, 2.5, 1.38, 0, 0, -pTilt);
      // Gatehouse roof deck supporting central tower slot
      pushGeo(woodBucket, beamRaw, 0, 2.52, 0, 5.55, 0.32, 2.35);
      // Flanking team-colored pitched gatehouse eaves leaving central tower pad clear
      for (const s of [-1, 1]) {
        pushGeo(roofBucket, gateRoofRaw, s * 2.15, 2.86, 0, 1.15, 0.68, 1.55, 0, Math.PI / 4, 0);
      }
    }

    return {
      woodGeo: mergeBucket(woodBucket, disposables),
      stoneGeo: mergeBucket(stoneBucket, disposables),
      roofGeo: roofBucket.length > 0 ? mergeBucket(roofBucket, disposables) : null,
    };
  };

  const wallStageAssets: Record<WallDamageStage, ReturnType<typeof buildWallStageGeometry>> = {
    intact: buildWallStageGeometry('intact'),
    damaged: buildWallStageGeometry('damaged'),
    critical: buildWallStageGeometry('critical'),
    breached: buildWallStageGeometry('breached'),
  };

  stakeShaft.dispose();
  stakeTip.dispose();
  beamRaw.dispose();
  gateRoofRaw.dispose();

  // Gate torches (8 total) + 4 Ground Glow Discs + 1 Gate Flag per side
  const torchPostRaw = new THREE.CylinderGeometry(0.08, 0.11, 0.95, 5);
  const torchFlameRaw = new THREE.OctahedronGeometry(0.2, 0);
  const torchPostBucket: THREE.BufferGeometry[] = [];
  const torchFlameBucket: THREE.BufferGeometry[] = [];
  const gateGlowBucket: THREE.BufferGeometry[] = [];
  const glowDiscRaw = new THREE.CircleGeometry(2.2, 14);
  glowDiscRaw.rotateX(-Math.PI / 2);

  const gateFlagPoleGeo = trackGeo(new THREE.CylinderGeometry(0.05, 0.06, 1.35, 5));
  const gateFlagGeo = trackGeo(new THREE.BoxGeometry(0.95, 0.42, 0.06));
  gateFlagGeo.translate(0.48, 0, 0);

  const beaconConeGeo = trackGeo(new THREE.ConeGeometry(0.75, 1.45, 4));
  beaconConeGeo.rotateX(Math.PI / 2);

  DIRECTIONS.forEach((dir) => {
    const rotY = getDirectionRotation(dir);
    const dirGroup = new THREE.Group();
    dirGroup.rotation.y = rotY;
    root.add(dirGroup);

    const wallGroup = new THREE.Group();
    const baseLocalPos = new THREE.Vector3(0, 0, -WALL_DISTANCE);
    wallGroup.position.copy(baseLocalPos);

    const stageGroups = {} as Record<WallDamageStage, THREE.Group>;
    (['intact', 'damaged', 'critical', 'breached'] as WallDamageStage[]).forEach((st) => {
      const sg = new THREE.Group();
      const assets = wallStageAssets[st];
      const woodMat = st === 'breached' ? mats.slotPadDisabled : mats.wood;
      const woodMesh = new THREE.Mesh(assets.woodGeo, woodMat);
      woodMesh.castShadow = true;
      woodMesh.receiveShadow = true;
      sg.add(woodMesh);

      const stoneMesh = new THREE.Mesh(
        assets.stoneGeo,
        st === 'breached' ? mats.slotPadDisabled : mats.buildingWall
      );
      stoneMesh.castShadow = true;
      stoneMesh.receiveShadow = true;
      sg.add(stoneMesh);

      if (assets.roofGeo) {
        const roofMesh = new THREE.Mesh(assets.roofGeo, teamPrimary);
        roofMesh.castShadow = true;
        roofMesh.receiveShadow = true;
        sg.add(roofMesh);
      }
      sg.visible = st === 'intact';
      wallGroup.add(sg);
      stageGroups[st] = sg;
    });

    // Gatehouse Flag (1 per wall face)
    const gfPole = new THREE.Mesh(gateFlagPoleGeo, mats.wood);
    gfPole.position.set(2.25, 3.25, 0);
    gfPole.castShadow = true;
    wallGroup.add(gfPole);

    const gfMesh = new THREE.Mesh(gateFlagGeo, teamAccent);
    gfMesh.position.set(2.25, 3.72, 0);
    gfMesh.castShadow = true;
    wallGroup.add(gfMesh);

    dirGroup.add(wallGroup);
    walls[dir] = { group: wallGroup, baseLocalPos, stageGroups, flagMesh: gfMesh };

    // 2 gate-flanking torches in island-local space (8 total per castle)
    const dirQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
    for (const sideSign of [-1, 1]) {
      const localTorch = new THREE.Vector3(
        sideSign * 2.55,
        0.48,
        -(WALL_DISTANCE + 0.95)
      ).applyQuaternion(dirQuat);
      tmpMat.compose(localTorch, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
      torchPostBucket.push(prepForMerge(torchPostRaw, tmpMat));

      localTorch.y = 1.08;
      tmpMat.compose(localTorch, new THREE.Quaternion(), new THREE.Vector3(1, 1.3, 1));
      torchFlameBucket.push(prepForMerge(torchFlameRaw, tmpMat));
    }

    // Translucent ground amber glow disc outside gate (night only)
    const glowPos = new THREE.Vector3(0, 0.04, -(WALL_DISTANCE + 1.5)).applyQuaternion(dirQuat);
    tmpMat.compose(glowPos, new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    gateGlowBucket.push(prepForMerge(glowDiscRaw, tmpMat));

    const beaconGroup = new THREE.Group();
    beaconGroup.position.set(0, 0.95, -DERIVED_MAP.spawnDistance - 0.5);
    const arrow = new THREE.Mesh(beaconConeGeo, mats.npcBeacon);
    arrow.rotation.x = Math.PI;
    arrow.castShadow = true;
    beaconGroup.add(arrow);
    beaconGroup.visible = false;
    dirGroup.add(beaconGroup);
    npcIncomingBeacons[dir] = beaconGroup;

    const anchor = new THREE.Object3D();
    anchor.position.set(0, 1.2, -(ISLAND_RADIUS + 1.3));
    dirGroup.add(anchor);
    directionAnchors[dir] = anchor;
  });

  torchPostRaw.dispose();
  torchFlameRaw.dispose();
  glowDiscRaw.dispose();

  const torchPostsMesh = new THREE.Mesh(mergeBucket(torchPostBucket, disposables), mats.wood);
  torchPostsMesh.castShadow = true;
  root.add(torchPostsMesh);

  const torchFlamesMesh = new THREE.Mesh(mergeBucket(torchFlameBucket, disposables), mats.torchFlame);
  root.add(torchFlamesMesh);

  const gateGlowMesh = new THREE.Mesh(mergeBucket(gateGlowBucket, disposables), mats.gateGlowDisc);
  root.add(gateGlowMesh);

  // 11. Stage A Path-Test Markers
  const testGeo = trackGeo(new THREE.ConeGeometry(0.45, 1.1, 6));
  testGeo.translate(0, 0.55, 0);
  const pathTestMarkers: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const marker = new THREE.Mesh(testGeo, mats.testMarker);
    marker.visible = false;
    marker.castShadow = true;
    marker.receiveShadow = true;
    root.add(marker);
    pathTestMarkers.push(marker);
  }

  // 12. Selection Ring Indicator (square chamfered ring around selected plinth)
  const ringGeo = trackGeo(new THREE.RingGeometry(1.15, 1.48, 4));
  ringGeo.rotateX(-Math.PI / 2);
  ringGeo.rotateY(Math.PI / 4);
  const selectionRing = new THREE.Mesh(ringGeo, mats.selectionRing);
  selectionRing.visible = false;
  selectionRing.position.y = 0.38;
  root.add(selectionRing);

  return {
    team,
    root,
    walls,
    towerPadsInstanced,
    courtyardPadsInstanced,
    courtyardSlots,
    npcIncomingBeacons,
    directionAnchors,
    selectionRing,
    flagMesh,
    flagBaseY,
    windmillBlades,
    pathTestMarkers,
    disposables,
  };
}
