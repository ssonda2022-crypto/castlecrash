import * as THREE from 'three';
import { GAME_CONFIG } from '../sim/configLoader';
import {
  DERIVED_MAP,
  LaneCountOption,
  computeDerivedMapForScale,
  computeLaneOffsets,
} from '../sim/mapDerived';
import { DIRECTIONS, Direction } from '../sim/types';
import { PaletteMaterials } from './materials';

import { computeCombatMetrics, countCoveringTowersAtPoint } from '../sim/combatMetrics';

export type FormationPreset = 'cluster' | 'spread4' | 'spread6' | 'front_back';
export type AoeRingId = 'none' | 'narrow' | 'medium' | 'wide';
export type TowerRangePreviewId = 'archer' | 'crossbow' | 'ballista';
export type HeroRangePreviewId = 'priest' | 'mage' | 'warlock';

export interface DensityTestConfig {
  enabled: boolean;
  direction: Direction;
  attackerCount: number; // 0..120
  defenderCount: number; // 0..60
  heroCount: number;     // 0..10
  separationEnabled: boolean;
  preset: FormationPreset;
  laneCount: LaneCountOption;
  aoePreview: AoeRingId;
  showRangeRings: boolean;
  showTowerCoverage: boolean;
  towerRangePreview: TowerRangePreviewId;
  heroRangePreview: HeroRangePreviewId;
}

export type DensityRole = 'attacker' | 'giant' | 'assassin' | 'ranged' | 'defender' | 'hero';

export interface DensityUnitAgent {
  id: number;
  team: 'enemy' | 'ally';
  role: DensityRole;
  lane: number;
  row: number;
  departureDelaySec: number;
  engaged: boolean;
  x: number;
  z: number;
  yaw: number;
  hp: number;
  maxHp: number;
  speed: number;
  radius: number;
  height: number;
  laneOffsetX: number;
  clashTimer: number;
  isHurrying: boolean;
}

export interface DensityCombatEvent {
  type: 'HERO_DEATH';
  direction: Direction;
  message: string;
}

export interface DensityTempoStats {
  elapsedSec: number;
  firstContactSec: number | null;
  eightyPctEngagedSec: number | null;
  engagedRatio: number;
}

export interface AoeEvaluationResult {
  narrowHits: number;
  mediumHits: number;
  wideHits: number;
  bestPoint: { x: number; z: number };
}

const MAX_INSTANCES = 190;
const MAX_HERO_RINGS = 24;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export function getDirectionUnitVector(dir: Direction): { dx: number; dz: number } {
  switch (dir) {
    case 'N':
      return { dx: 0, dz: -1 };
    case 'E':
      return { dx: 1, dz: 0 };
    case 'S':
      return { dx: 0, dz: 1 };
    case 'W':
      return { dx: -1, dz: 0 };
  }
}

export function buildPresetAttackerLayout(
  preset: FormationPreset,
  attackerCount: number,
  heroCount: number,
  castleScale: number,
  laneCountOverride?: LaneCountOption
): {
  x: number;
  z: number;
  lane: number;
  row: number;
  delaySec: number;
  role: DensityRole;
  laneOffsetX: number;
  speed: number;
  height: number;
}[] {
  const m = computeDerivedMapForScale(castleScale, laneCountOverride);
  const effectiveLanes: LaneCountOption =
    preset === 'spread6' ? 6 : preset === 'spread4' ? 4 : m.laneCount;
  const { offsets } = computeLaneOffsets(castleScale, effectiveLanes);
  const dirVec = { dx: 0, dz: -1 }; // N-canonical local coordinates; caller rotates for direction
  const rx = -dirVec.dz;
  const rz = dirVec.dx;

  const result: {
    x: number;
    z: number;
    lane: number;
    row: number;
    delaySec: number;
    role: DensityRole;
    laneOffsetX: number;
    speed: number;
    height: number;
  }[] = [];

  const total = Math.max(0, attackerCount);
  const spawnR = m.spawnDistance;

  for (let i = 0; i < total; i++) {
    // Standard army wave mix: soldiers (12s), ranged (14s), giants (18s)
    let role: DensityRole = 'attacker';
    let speed = m.unitWalkSpeeds.soldier;
    let height = m.unitHeights.soldier;
    if (i % 10 === 9) {
      role = 'giant';
      speed = m.unitWalkSpeeds.giant;
      height = m.unitHeights.giant;
    } else if (i % 3 === 2) {
      role = 'ranged';
      speed = m.unitWalkSpeeds.ranged;
      height = m.unitHeights.soldier;
    }

    let lane = i % offsets.length;
    let laneOffsetX = offsets[lane];
    let row = 0;
    let delaySec = 0;
    let startOffsetAlong = 0;

    if (preset === 'cluster') {
      lane = Math.floor(offsets.length / 2);
      const col = i % 3;
      const rank = Math.floor(i / 3);
      laneOffsetX = (col - 1) * 1.45;
      const third = Math.max(1, Math.ceil(total / 3));
      row = Math.min(2, Math.floor(i / third));
      delaySec = row * 1.5;
      startOffsetAlong = rank * 1.45;
    } else if (preset === 'spread4' || preset === 'spread6') {
      const perLane = Math.max(1, Math.ceil(total / offsets.length));
      const idxInLane = Math.floor(i / offsets.length);
      row = Math.min(2, Math.floor((idxInLane / perLane) * 3));
      // 3 rows with max 3.0s stagger (0s, 1.5s, 3.0s)
      delaySec = row * 1.5;
      startOffsetAlong = idxInLane * 1.45;
    } else {
      // 'front_back': clear 3-row echelon (전열 0s / 중열 1.5s / 후열 3.0s)
      const third = Math.max(1, Math.ceil(total / 3));
      row = Math.min(2, Math.floor(i / third));
      delaySec = row * 1.5;
      laneOffsetX = offsets[i % offsets.length];
      const idxInRowLane = Math.floor((i % third) / offsets.length);
      startOffsetAlong = row * 2.2 + idxInRowLane * 1.45;
    }

    const r = spawnR + startOffsetAlong;
    result.push({
      x: dirVec.dx * r + rx * laneOffsetX,
      z: dirVec.dz * r + rz * laneOffsetX,
      lane,
      row,
      delaySec,
      role,
      laneOffsetX,
      speed,
      height,
    });
  }

  // Optional extra enemy heroes (used in preset AOE evaluations if needed)
  for (let h = 0; h < heroCount; h++) {
    const lane = h % offsets.length;
    const laneOffsetX = preset === 'cluster' ? ((h % 2) - 0.5) * 0.7 : offsets[lane];
    const r = spawnR + 0.4;
    result.push({
      x: dirVec.dx * r + rx * laneOffsetX,
      z: dirVec.dz * r + rz * laneOffsetX,
      lane,
      row: 1,
      delaySec: 1.0,
      role: 'hero',
      laneOffsetX,
      speed: m.unitWalkSpeeds.hero,
      height: m.unitHeights.hero,
    });
  }

  return result;
}

export function evaluateBestClusterAoeFromPoints(
  points: { x: number; z: number }[]
): AoeEvaluationResult {
  if (points.length === 0) {
    return { narrowHits: 0, mediumHits: 0, wideHits: 0, bestPoint: { x: 0, z: 0 } };
  }
  const rN = GAME_CONFIG.aoe.rings.narrow.radius;
  const rM = GAME_CONFIG.aoe.rings.medium.radius;
  const rW = GAME_CONFIG.aoe.rings.wide.radius;

  let bestNarrow = 0;
  let bestMedium = 0;
  let bestWide = 0;
  let bestPoint = { x: points[0].x, z: points[0].z };

  for (let i = 0; i < points.length; i++) {
    const cx = points[i].x;
    const cz = points[i].z;
    let cN = 0;
    let cM = 0;
    let cW = 0;
    for (let j = 0; j < points.length; j++) {
      const d = Math.hypot(points[j].x - cx, points[j].z - cz);
      if (d <= rN) cN++;
      if (d <= rM) cM++;
      if (d <= rW) cW++;
    }
    if (cN > bestNarrow) {
      bestNarrow = cN;
      bestPoint = { x: cx, z: cz };
    }
    if (cM > bestMedium) bestMedium = cM;
    if (cW > bestWide) bestWide = cW;
  }

  return {
    narrowHits: bestNarrow,
    mediumHits: bestMedium,
    wideHits: bestWide,
    bestPoint,
  };
}

export class DensityTestManager {
  public readonly group = new THREE.Group();
  private readonly bodyGeo: THREE.BoxGeometry;
  private readonly headGeo: THREE.SphereGeometry;
  private readonly ringGeo: THREE.RingGeometry;
  private readonly aoeRingGeo: THREE.RingGeometry;
  private readonly aoeFillGeo: THREE.CircleGeometry;

  private readonly bodyMat: THREE.MeshLambertMaterial;
  private readonly headMat: THREE.MeshLambertMaterial;
  private readonly ringMat: THREE.MeshLambertMaterial;
  private readonly aoeRingMat: THREE.MeshLambertMaterial;
  private readonly aoeFillMat: THREE.MeshLambertMaterial;
  private readonly centralRangeMat: THREE.MeshLambertMaterial;
  private readonly towerRangeMat: THREE.MeshLambertMaterial;
  private readonly heroRangeMat: THREE.MeshLambertMaterial;
  private readonly covArcherMat: THREE.MeshLambertMaterial;
  private readonly covCrossbowMat: THREE.MeshLambertMaterial;
  private readonly covBallistaMat: THREE.MeshLambertMaterial;

  private readonly bodyMesh: THREE.InstancedMesh;
  private readonly headMesh: THREE.InstancedMesh;
  private readonly heroRingMesh: THREE.InstancedMesh;
  private readonly aoeRingMesh: THREE.Mesh;
  private readonly aoeFillMesh: THREE.Mesh;

  private readonly rangeUnitGeo: THREE.RingGeometry;
  private readonly covRingGeo: THREE.RingGeometry;
  private readonly covBadgeGeo: THREE.PlaneGeometry;
  private readonly rangeOverlayGroup = new THREE.Group();
  private readonly towerCoverageGroup = new THREE.Group();
  private readonly centralRangeMesh: THREE.Mesh;
  private readonly gateTowerRangeMesh: THREE.Mesh;
  private readonly cornerTowerRangeLeftMesh: THREE.Mesh;
  private readonly cornerTowerRangeRightMesh: THREE.Mesh;
  private readonly rangedHeroRangeMesh: THREE.Mesh;

  private readonly covTowerRings: {
    towerIndex: number;
    tier: 'archer' | 'crossbow' | 'ballista';
    mesh: THREE.Mesh;
  }[] = [];
  private covBadgeMeshes: THREE.Mesh[] = [];
  private covBadgeMaterials: THREE.MeshLambertMaterial[] = [];
  private readonly covBadgeTexCache = new Map<string, THREE.CanvasTexture>();
  private lastCoverageKey = '';

  private readonly mats: PaletteMaterials;

  private config: DensityTestConfig = {
    enabled: false,
    direction: 'N',
    attackerCount: 60,
    defenderCount: 30,
    heroCount: 6,
    separationEnabled: true,
    preset: 'spread4',
    laneCount: GAME_CONFIG.map.lanes.count === 6 ? 6 : 4,
    aoePreview: 'narrow',
    showRangeRings: false,
    showTowerCoverage: false,
    towerRangePreview: 'archer',
    heroRangePreview: 'mage',
  };

  private agents: DensityUnitAgent[] = [];
  private nextId = 1;
  private seedCounter = 1;

  private elapsedTestSec = 0;
  private firstContactSec: number | null = null;
  private eightyPctEngagedSec: number | null = null;

  private minDotWorldWidth = 0;
  private minRingWorldScale = 0;

  constructor(mats: PaletteMaterials) {
    this.mats = mats;
    this.group.name = 'density-test-units';

    // Normalized unit height = 1.0 so instance scale.y directly equals 0.8 / 1.4 / 2.0m
    this.bodyGeo = new THREE.BoxGeometry(1.04, 0.62, 0.78);
    this.bodyGeo.translate(0, 0.31, 0);
    this.headGeo = new THREE.SphereGeometry(0.19, 6, 5);
    this.headGeo.translate(0, 0.81, 0);

    this.ringGeo = new THREE.RingGeometry(0.72, 1.0, 16);
    this.ringGeo.rotateX(-Math.PI / 2);

    this.aoeRingGeo = new THREE.RingGeometry(0.92, 1.0, 40);
    this.aoeRingGeo.rotateX(-Math.PI / 2);
    this.aoeFillGeo = new THREE.CircleGeometry(1.0, 40);
    this.aoeFillGeo.rotateX(-Math.PI / 2);

    this.bodyMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    this.headMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
    this.ringMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(GAME_CONFIG.art.day.npcBeacon),
      emissiveIntensity: 0.45,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    this.aoeRingMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.narrow.color),
      emissive: new THREE.Color(GAME_CONFIG.aoe.rings.narrow.color),
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.aoeFillMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.narrow.color),
      emissive: new THREE.Color(GAME_CONFIG.aoe.rings.narrow.color),
      emissiveIntensity: 0.35,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.bodyMesh = new THREE.InstancedMesh(this.bodyGeo, this.bodyMat, MAX_INSTANCES);
    this.headMesh = new THREE.InstancedMesh(this.headGeo, this.headMat, MAX_INSTANCES);
    this.heroRingMesh = new THREE.InstancedMesh(this.ringGeo, this.ringMat, MAX_HERO_RINGS);

    this.bodyMesh.castShadow = true;
    this.bodyMesh.receiveShadow = true;
    this.headMesh.castShadow = true;
    this.headMesh.receiveShadow = true;
    this.bodyMesh.frustumCulled = false;
    this.headMesh.frustumCulled = false;
    this.heroRingMesh.frustumCulled = false;
    this.bodyMesh.count = 0;
    this.headMesh.count = 0;
    this.heroRingMesh.count = 0;

    this.aoeRingMesh = new THREE.Mesh(this.aoeRingGeo, this.aoeRingMat);
    this.aoeFillMesh = new THREE.Mesh(this.aoeFillGeo, this.aoeFillMat);
    this.aoeRingMesh.position.y = 0.08;
    this.aoeFillMesh.position.y = 0.07;
    this.aoeRingMesh.visible = false;
    this.aoeFillMesh.visible = false;

    this.rangeUnitGeo = new THREE.RingGeometry(0.965, 1.0, 56);
    this.rangeUnitGeo.rotateX(-Math.PI / 2);

    this.centralRangeMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.art.day.slotPadHover),
      emissive: new THREE.Color(GAME_CONFIG.art.day.slotPadHover),
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.towerRangeMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.art.day.slotPadSelected),
      emissive: new THREE.Color(GAME_CONFIG.art.day.slotPadSelected),
      emissiveIntensity: 0.6,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.heroRangeMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.medium.color),
      emissive: new THREE.Color(GAME_CONFIG.aoe.rings.medium.color),
      emissiveIntensity: 0.65,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    this.centralRangeMesh = new THREE.Mesh(this.rangeUnitGeo, this.centralRangeMat);
    this.gateTowerRangeMesh = new THREE.Mesh(this.rangeUnitGeo, this.towerRangeMat);
    this.cornerTowerRangeLeftMesh = new THREE.Mesh(this.rangeUnitGeo, this.towerRangeMat);
    this.cornerTowerRangeRightMesh = new THREE.Mesh(this.rangeUnitGeo, this.towerRangeMat);
    this.rangedHeroRangeMesh = new THREE.Mesh(this.rangeUnitGeo, this.heroRangeMat);

    this.centralRangeMesh.position.y = 0.11;
    this.gateTowerRangeMesh.position.y = 0.12;
    this.cornerTowerRangeLeftMesh.position.y = 0.12;
    this.cornerTowerRangeRightMesh.position.y = 0.12;
    this.rangedHeroRangeMesh.position.y = 0.13;

    this.rangeOverlayGroup.add(
      this.centralRangeMesh,
      this.gateTowerRangeMesh,
      this.cornerTowerRangeLeftMesh,
      this.cornerTowerRangeRightMesh,
      this.rangedHeroRangeMesh
    );
    this.rangeOverlayGroup.visible = false;

    this.covRingGeo = new THREE.RingGeometry(0.972, 1.0, 64);
    this.covRingGeo.rotateX(-Math.PI / 2);
    this.covBadgeGeo = new THREE.PlaneGeometry(2.8, 1.65);
    this.covBadgeGeo.rotateX(-Math.PI / 2);

    this.covArcherMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.wide.color),
      emissive: new THREE.Color(GAME_CONFIG.aoe.rings.wide.color),
      emissiveIntensity: 0.7,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.covCrossbowMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.medium.color),
      emissive: new THREE.Color(GAME_CONFIG.aoe.rings.medium.color),
      emissiveIntensity: 0.7,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.covBallistaMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.narrow.color),
      emissive: new THREE.Color(GAME_CONFIG.aoe.rings.narrow.color),
      emissiveIntensity: 0.7,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const tierConfigs: {
      tier: 'archer' | 'crossbow' | 'ballista';
      mat: THREE.MeshLambertMaterial;
      y: number;
    }[] = [
      { tier: 'archer', mat: this.covArcherMat, y: 0.115 },
      { tier: 'crossbow', mat: this.covCrossbowMat, y: 0.12 },
      { tier: 'ballista', mat: this.covBallistaMat, y: 0.125 },
    ];
    for (let towerIndex = 0; towerIndex < 3; towerIndex++) {
      for (const tc of tierConfigs) {
        const mesh = new THREE.Mesh(this.covRingGeo, tc.mat);
        mesh.position.y = tc.y;
        this.towerCoverageGroup.add(mesh);
        this.covTowerRings.push({ towerIndex, tier: tc.tier, mesh });
      }
    }
    this.towerCoverageGroup.visible = false;

    this.group.add(
      this.bodyMesh,
      this.headMesh,
      this.heroRingMesh,
      this.aoeRingMesh,
      this.aoeFillMesh,
      this.rangeOverlayGroup,
      this.towerCoverageGroup
    );
    this.group.visible = false;
  }

  private nextRand(): number {
    this.seedCounter = (this.seedCounter * 1664525 + 1013904223) >>> 0;
    return this.seedCounter / 4294967296;
  }

  public getConfig(): DensityTestConfig {
    return { ...this.config };
  }

  public getTempoStats(): DensityTempoStats {
    const attackers = this.agents.filter((a) => a.team === 'enemy');
    const engagedCount = attackers.filter((a) => a.engaged).length;
    return {
      elapsedSec: Number(this.elapsedTestSec.toFixed(1)),
      firstContactSec:
        this.firstContactSec !== null ? Number(this.firstContactSec.toFixed(1)) : null,
      eightyPctEngagedSec:
        this.eightyPctEngagedSec !== null
          ? Number(this.eightyPctEngagedSec.toFixed(1))
          : null,
      engagedRatio: attackers.length > 0 ? engagedCount / attackers.length : 0,
    };
  }

  public setMinimumScreenSizes(minDotWorldWidth: number, minRingWorldScale: number): void {
    this.minDotWorldWidth = minDotWorldWidth;
    this.minRingWorldScale = minRingWorldScale;
  }

  public setConfig(next: DensityTestConfig): void {
    const prev = this.config;
    const needRebuild =
      next.enabled !== prev.enabled ||
      next.direction !== prev.direction ||
      next.attackerCount !== prev.attackerCount ||
      next.defenderCount !== prev.defenderCount ||
      next.heroCount !== prev.heroCount ||
      next.preset !== prev.preset ||
      next.laneCount !== prev.laneCount;

    this.config = { ...next };
    this.group.visible = next.enabled || next.showRangeRings || next.showTowerCoverage;
    this.rangeOverlayGroup.visible = next.showRangeRings;
    this.towerCoverageGroup.visible = next.showTowerCoverage;

    if (!next.enabled) {
      this.agents = [];
      this.bodyMesh.count = 0;
      this.headMesh.count = 0;
      this.heroRingMesh.count = 0;
      this.aoeRingMesh.visible = false;
      this.aoeFillMesh.visible = false;
      this.syncRangeRings();
      this.syncTowerCoverage();
      return;
    }

    if (needRebuild) {
      this.rebuildAgents();
    }
    this.syncAoeVisual();
    this.syncRangeRings();
    this.syncTowerCoverage();
  }

  public restartFormation(): void {
    if (!this.config.enabled) return;
    this.rebuildAgents();
    this.syncAoeVisual();
    this.syncRangeRings();
    this.syncTowerCoverage();
  }

  private getCurrentDerived() {
    return computeDerivedMapForScale(DERIVED_MAP.castleScale, this.config.laneCount);
  }

  private rebuildAgents(): void {
    this.seedCounter = 4242;
    this.agents = [];
    this.elapsedTestSec = 0;
    this.firstContactSec = null;
    this.eightyPctEngagedSec = null;

    const m = this.getCurrentDerived();
    const { dx, dz } = getDirectionUnitVector(this.config.direction);
    const rx = -dz;
    const rz = dx;

    const atkN = Math.max(0, Math.min(120, Math.round(this.config.attackerCount)));
    const defN = Math.max(0, Math.min(60, Math.round(this.config.defenderCount)));
    const heroN = Math.max(0, Math.min(10, Math.round(this.config.heroCount)));

    // Spawn attackers at outer spawn edge (zero instant contact at t = 0)
    const layout = buildPresetAttackerLayout(
      this.config.preset,
      atkN,
      0,
      m.castleScale,
      this.config.laneCount
    );

    for (let i = 0; i < layout.length; i++) {
      const item = layout[i];
      const spawnDist = m.spawnDistance + (item.z + m.spawnDistance) * -1; // preserves stagger offset outside spawn
      const r = Math.max(m.spawnDistance - 0.3, spawnDist);
      this.agents.push({
        id: this.nextId++,
        team: 'enemy',
        role: item.role,
        lane: item.lane,
        row: item.row,
        departureDelaySec: item.delaySec,
        engaged: false,
        x: dx * r + rx * item.laneOffsetX,
        z: dz * r + rz * item.laneOffsetX,
        yaw: Math.atan2(-dx, -dz),
        hp: item.role === 'giant' ? 280 : 100,
        maxHp: item.role === 'giant' ? 280 : 100,
        speed: item.speed,
        radius: item.role === 'giant' ? 0.72 : 0.52,
        height: item.height,
        laneOffsetX: item.laneOffsetX,
        clashTimer: 0,
        isHurrying: false,
      });
    }

    // Spawn Defenders in open field just outside castle wall (wallDistance + 0.85..1.35)
    const { offsets } = computeLaneOffsets(m.castleScale, this.config.laneCount);
    for (let i = 0; i < defN; i++) {
      const lane = i % offsets.length;
      const laneOffsetX = offsets[lane] + (this.nextRand() - 0.5) * 0.9;
      const row = Math.floor(i / offsets.length);
      const dist = m.wallDistance + 0.85 + (row % 3) * 0.25;
      this.agents.push({
        id: this.nextId++,
        team: 'ally',
        role: 'defender',
        lane,
        row,
        departureDelaySec: 0,
        engaged: false,
        x: dx * dist + rx * laneOffsetX,
        z: dz * dist + rz * laneOffsetX,
        yaw: Math.atan2(dx, dz),
        hp: 115,
        maxHp: 115,
        speed: m.unitWalkSpeeds.soldier,
        radius: 0.52,
        height: m.unitHeights.soldier,
        laneOffsetX,
        clashTimer: 0,
        isHurrying: false,
      });
    }

    // Spawn Ally Heroes in front open field
    for (let i = 0; i < heroN; i++) {
      const lane = i % offsets.length;
      const laneOffsetX = offsets[lane];
      const dist = m.wallDistance + 1.15;
      this.agents.push({
        id: this.nextId++,
        team: 'ally',
        role: 'hero',
        lane,
        row: 0,
        departureDelaySec: 0,
        engaged: false,
        x: dx * dist + rx * laneOffsetX,
        z: dz * dist + rz * laneOffsetX,
        yaw: Math.atan2(dx, dz),
        hp: 340,
        maxHp: 340,
        speed: m.unitWalkSpeeds.hero,
        radius: 0.64,
        height: m.unitHeights.hero,
        laneOffsetX,
        clashTimer: 0,
        isHurrying: false,
      });
    }

    this.syncInstanceBuffers();
  }

  public evaluateAoeHits(): AoeEvaluationResult {
    const enemyPts = this.agents
      .filter((a) => a.team === 'enemy')
      .map((a) => ({ x: a.x, z: a.z }));
    return evaluateBestClusterAoeFromPoints(enemyPts);
  }

  private syncAoeVisual(): void {
    const mode = this.config.aoePreview;
    if (!this.config.enabled || mode === 'none') {
      this.aoeRingMesh.visible = false;
      this.aoeFillMesh.visible = false;
      return;
    }

    const cfg = GAME_CONFIG.aoe.rings[mode];
    const evalRes = this.evaluateAoeHits();
    const { dx, dz } = getDirectionUnitVector(this.config.direction);
    const m = this.getCurrentDerived();
    const fallbackDist = m.wallDistance + m.approachLength * 0.45;
    const cx = this.agents.length > 0 ? evalRes.bestPoint.x : dx * fallbackDist;
    const cz = this.agents.length > 0 ? evalRes.bestPoint.z : dz * fallbackDist;

    this.aoeRingMesh.visible = true;
    this.aoeFillMesh.visible = true;
    this.aoeRingMesh.position.set(cx, 0.08, cz);
    this.aoeFillMesh.position.set(cx, 0.07, cz);
    this.aoeRingMesh.scale.setScalar(cfg.radius);
    this.aoeFillMesh.scale.setScalar(cfg.radius);

    this.aoeRingMat.color.set(cfg.color);
    this.aoeRingMat.emissive.set(cfg.color);
    this.aoeFillMat.color.set(cfg.color);
    this.aoeFillMat.emissive.set(cfg.color);
  }

  public getCountsByDirection(): Record<Direction, { ally: number; enemy: number }> {
    const out: Record<Direction, { ally: number; enemy: number }> = {
      N: { ally: 0, enemy: 0 },
      E: { ally: 0, enemy: 0 },
      S: { ally: 0, enemy: 0 },
      W: { ally: 0, enemy: 0 },
    };
    if (!this.config.enabled) return out;
    const d = this.config.direction;
    for (const a of this.agents) {
      if (a.team === 'enemy') out[d].enemy += 1;
      else out[d].ally += 1;
    }
    return out;
  }

  private syncRangeRings(): void {
    if (!this.config.showRangeRings) {
      this.rangeOverlayGroup.visible = false;
      return;
    }
    this.rangeOverlayGroup.visible = true;

    const metrics = computeCombatMetrics();
    const m = this.getCurrentDerived();
    const { dx, dz } = getDirectionUnitVector(this.config.direction);
    const rx = -dz;
    const rz = dx;
    const wallR = m.wallDistance;

    // 1. Central Tower Ring (wallDistance + 2.0)
    this.centralRangeMesh.position.set(0, 0.11, 0);
    this.centralRangeMesh.scale.setScalar(metrics.centralTowerRangeM);

    // 2. Wall Tower Rings (Gatehouse + Left/Right Corner Bastions on active direction)
    const towerRow = metrics.preContactFiringRows.find(
      (r) => r.id === this.config.towerRangePreview
    );
    const towerRadius = towerRow ? towerRow.rangeM : GAME_CONFIG.buildings.defenseTowers.archer.range;
    this.gateTowerRangeMesh.position.set(dx * wallR, 0.12, dz * wallR);
    this.gateTowerRangeMesh.scale.setScalar(towerRadius);

    this.cornerTowerRangeLeftMesh.position.set(
      dx * wallR - rx * wallR,
      0.12,
      dz * wallR - rz * wallR
    );
    this.cornerTowerRangeLeftMesh.scale.setScalar(towerRadius);

    this.cornerTowerRangeRightMesh.position.set(
      dx * wallR + rx * wallR,
      0.12,
      dz * wallR + rz * wallR
    );
    this.cornerTowerRangeRightMesh.scale.setScalar(towerRadius);

    // 3. Ranged Hero Ring (tracks live hero if active, otherwise forecourt hero post)
    const heroRow = metrics.preContactFiringRows.find(
      (r) => r.id === this.config.heroRangePreview
    );
    const heroRadius = heroRow ? heroRow.rangeM : GAME_CONFIG.units.heroes.mage.range;
    const activeHero = this.agents.find((a) => a.team === 'ally' && a.role === 'hero');
    if (activeHero) {
      this.rangedHeroRangeMesh.position.set(activeHero.x, 0.13, activeHero.z);
    } else {
      const hx = dx * (wallR + 1.15);
      const hz = dz * (wallR + 1.15);
      this.rangedHeroRangeMesh.position.set(hx, 0.13, hz);
    }
    this.rangedHeroRangeMesh.scale.setScalar(heroRadius);
  }

  private getCoverageBadgeTexture(
    depthLabel: string,
    archerHits: number,
    crossbowHits: number,
    ballistaHits: number
  ): THREE.CanvasTexture | null {
    const key = `${depthLabel}_${archerHits}_${crossbowHits}_${ballistaHits}`;
    const existing = this.covBadgeTexCache.get(key);
    if (existing) return existing;
    if (typeof document === 'undefined') return null;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 144;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const bgColor = GAME_CONFIG.art.night.skyTop;
    const borderColor = GAME_CONFIG.art.day.rockLight;
    const textMuted = GAME_CONFIG.art.night.rockLight;
    const archerColor = GAME_CONFIG.aoe.rings.wide.color;
    const crossbowColor = GAME_CONFIG.aoe.rings.medium.color;
    const ballistaColor = GAME_CONFIG.aoe.rings.narrow.color;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = bgColor;
    ctx.globalAlpha = 0.92;
    ctx.beginPath();
    ctx.roundRect(8, 8, canvas.width - 16, canvas.height - 16, 20);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.lineWidth = 5;
    ctx.strokeStyle = borderColor;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 28px monospace';
    ctx.fillStyle = textMuted;
    ctx.fillText(depthLabel, canvas.width / 2, 34);

    const xs = [60, 128, 196];
    const items = [
      { val: archerHits, color: archerColor },
      { val: crossbowHits, color: crossbowColor },
      { val: ballistaHits, color: ballistaColor },
    ];
    ctx.font = '900 56px monospace';
    items.forEach((item, idx) => {
      ctx.fillStyle = item.color;
      ctx.fillText(String(item.val), xs[idx], 92);
    });

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    this.covBadgeTexCache.set(key, tex);
    return tex;
  }

  private clearCoverageBadges(): void {
    for (const mesh of this.covBadgeMeshes) {
      this.towerCoverageGroup.remove(mesh);
    }
    for (const mat of this.covBadgeMaterials) {
      mat.dispose();
    }
    this.covBadgeMeshes = [];
    this.covBadgeMaterials = [];
  }

  private syncTowerCoverage(): void {
    if (!this.config.showTowerCoverage) {
      this.towerCoverageGroup.visible = false;
      return;
    }
    this.towerCoverageGroup.visible = true;

    const metrics = computeCombatMetrics();
    const m = this.getCurrentDerived();
    const dir = this.config.direction;
    const { dx, dz } = getDirectionUnitVector(dir);
    const rx = -dz;
    const rz = dx;
    const wallR = m.wallDistance;

    const towerCoords: [number, number][] = [
      [dx * wallR, dz * wallR],
      [dx * wallR - rx * wallR, dz * wallR - rz * wallR],
      [dx * wallR + rx * wallR, dz * wallR + rz * wallR],
    ];
    const tierRadii: Record<'archer' | 'crossbow' | 'ballista', number> = {
      archer: metrics.archerRangeM,
      crossbow: metrics.crossbowRangeM,
      ballista: metrics.ballistaRangeM,
    };
    for (const entry of this.covTowerRings) {
      const [tx, tz] = towerCoords[entry.towerIndex];
      const y = entry.mesh.position.y;
      entry.mesh.position.set(tx, y, tz);
      entry.mesh.scale.setScalar(tierRadii[entry.tier]);
    }

    const badgeKey = `${dir}_${this.config.laneCount}_${metrics.archerRangeM}_${metrics.crossbowRangeM}_${metrics.ballistaRangeM}`;
    if (badgeKey === this.lastCoverageKey && this.covBadgeMeshes.length > 0) {
      return;
    }
    this.lastCoverageKey = badgeKey;
    this.clearCoverageBadges();

    const { offsets } = computeLaneOffsets(m.castleScale, this.config.laneCount);
    const depths: { dist: number; label: string }[] = [
      { dist: 1.5, label: '1.5m' },
      { dist: 8.0, label: '8.0m' },
    ];
    const badgeYaw = Math.atan2(-dx, -dz);

    for (const depth of depths) {
      const r = wallR + depth.dist;
      for (let i = 0; i < offsets.length; i++) {
        const offsetX = offsets[i];
        const aHits = countCoveringTowersAtPoint(dir, depth.dist, offsetX, metrics.archerRangeM);
        const cHits = countCoveringTowersAtPoint(dir, depth.dist, offsetX, metrics.crossbowRangeM);
        const bHits = countCoveringTowersAtPoint(dir, depth.dist, offsetX, metrics.ballistaRangeM);
        const tex = this.getCoverageBadgeTexture(depth.label, aHits, cHits, bHits);
        if (!tex) continue;

        const mat = new THREE.MeshLambertMaterial({
          color: 0xffffff,
          map: tex,
          emissive: 0xffffff,
          emissiveMap: tex,
          emissiveIntensity: 0.85,
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
        const mesh = new THREE.Mesh(this.covBadgeGeo, mat);
        mesh.position.set(dx * r + rx * offsetX, 0.145, dz * r + rz * offsetX);
        mesh.rotation.y = badgeYaw;
        this.towerCoverageGroup.add(mesh);
        this.covBadgeMeshes.push(mesh);
        this.covBadgeMaterials.push(mat);
      }
    }
  }

  /**
   * Advances simulation by scaledSimDt (0 when paused).
   * Visual buffers + AOE/range rings still refresh even when paused so zoom/camera updates remain smooth.
   */
  public update(scaledSimDt: number, onEvent?: (evt: DensityCombatEvent) => void): void {
    if (!this.config.enabled && !this.config.showRangeRings && !this.config.showTowerCoverage) return;

    if (this.config.enabled) {
      if (scaledSimDt > 0) {
        this.stepSimulation(scaledSimDt, onEvent);
      }
      this.syncAoeVisual();
      this.syncInstanceBuffers();
    }
    this.syncRangeRings();
    this.syncTowerCoverage();
  }

  private stepSimulation(
    dt: number,
    onEvent?: (evt: DensityCombatEvent) => void
  ): void {
    this.elapsedTestSec += dt;

    const m = this.getCurrentDerived();
    const dir = this.config.direction;
    const { dx, dz } = getDirectionUnitVector(dir);
    const rx = -dz;
    const rz = dx;
    const wallR = m.wallDistance;
    const approachHalfW = m.approachWidth * 0.48;
    const sepRadius = m.separationRadius;
    const sepStrength = GAME_CONFIG.map.unitNavigation.separationStrength;

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.team === 'enemy') {
        if (this.elapsedTestSec < a.departureDelaySec) {
          continue; // Staggered rear row departure
        }

        // Engage ONLY nearby defenders (straight lane progression, no cross-lane wandering)
        let nearestDef: DensityUnitAgent | null = null;
        let nearestDist = 2.6;
        for (let j = 0; j < this.agents.length; j++) {
          const b = this.agents[j];
          if (b.team !== 'ally') continue;
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < nearestDist) {
            nearestDist = d;
            nearestDef = b;
          }
        }

        if (nearestDef && nearestDist <= 1.35) {
          a.engaged = true;
          a.clashTimer += dt;
          a.yaw = Math.atan2(nearestDef.x - a.x, nearestDef.z - a.z);
          nearestDef.hp -= (a.role === 'giant' ? 24 : 14) * dt;
          if (this.firstContactSec === null) {
            this.firstContactSec = this.elapsedTestSec;
          }
        } else {
          // March straight toward this lane's wall segment (laneOffsetX fixed)
          const targetX = dx * (wallR + 0.9) + rx * a.laneOffsetX;
          const targetZ = dz * (wallR + 0.9) + rz * a.laneOffsetX;
          const vx = targetX - a.x;
          const vz = targetZ - a.z;
          const distToWall = Math.hypot(vx, vz);
          if (distToWall <= 1.2) {
            a.engaged = true;
            if (this.firstContactSec === null) {
              this.firstContactSec = this.elapsedTestSec;
            }
            // Loop back to spawn after brief wall hit so density holds steady
            const respawnR = m.spawnDistance;
            a.x = dx * respawnR + rx * a.laneOffsetX;
            a.z = dz * respawnR + rz * a.laneOffsetX;
          } else {
            a.x += (vx / distToWall) * a.speed * dt;
            a.z += (vz / distToWall) * a.speed * dt;
            a.yaw = Math.atan2(vx, vz);
          }
        }
      } else {
        // Defender / Hero holds wall forecourt and engages ONLY nearby attackers in its lane area
        let nearestAtk: DensityUnitAgent | null = null;
        let nearestDist = 1.85;
        for (let j = 0; j < this.agents.length; j++) {
          const b = this.agents[j];
          if (b.team !== 'enemy') continue;
          const d = Math.hypot(b.x - a.x, b.z - a.z);
          if (d < nearestDist) {
            nearestDist = d;
            nearestAtk = b;
          }
        }

        if (nearestAtk && nearestDist <= 1.35) {
          a.clashTimer += dt;
          a.yaw = Math.atan2(nearestAtk.x - a.x, nearestAtk.z - a.z);
          nearestAtk.hp -= (a.role === 'hero' ? 32 : 16) * dt;
          nearestAtk.engaged = true;
          if (this.firstContactSec === null) {
            this.firstContactSec = this.elapsedTestSec;
          }
        } else if (nearestAtk) {
          const vx = nearestAtk.x - a.x;
          const vz = nearestAtk.z - a.z;
          const len = Math.max(0.001, Math.hypot(vx, vz));
          a.x += (vx / len) * a.speed * dt;
          a.z += (vz / len) * a.speed * dt;
          a.yaw = Math.atan2(vx, vz);
        }
      }
    }

    // Track 80% engaged milestone
    if (this.eightyPctEngagedSec === null) {
      let atkTotal = 0;
      let atkEngaged = 0;
      for (const a of this.agents) {
        if (a.team === 'enemy') {
          atkTotal++;
          if (a.engaged) atkEngaged++;
        }
      }
      if (atkTotal > 0 && atkEngaged / atkTotal >= 0.8) {
        this.eightyPctEngagedSec = this.elapsedTestSec;
      }
    }

    // Respawn defeated units & emit hero death alert
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      if (a.hp <= 0) {
        if (a.role === 'hero') {
          onEvent?.({
            type: 'HERO_DEATH',
            direction: dir,
            message: `${dir} 방면 영웅 사망 (전술 테스트)`,
          });
        }
        a.hp = a.maxHp;
        a.clashTimer = 0;
        if (a.team === 'enemy') {
          a.x = dx * m.spawnDistance + rx * a.laneOffsetX;
          a.z = dz * m.spawnDistance + rz * a.laneOffsetX;
        } else {
          const dist = m.wallDistance + (a.role === 'hero' ? 2.1 : 1.5);
          a.x = dx * dist + rx * a.laneOffsetX;
          a.z = dz * dist + rz * a.laneOffsetX;
        }
      }
    }

    // Separation with separationRadius = 1.44 (bounded per-frame push to avoid launch spikes)
    if (this.config.separationEnabled && this.agents.length > 1) {
      const dispX = new Float32Array(this.agents.length);
      const dispZ = new Float32Array(this.agents.length);
      for (let i = 0; i < this.agents.length; i++) {
        const a = this.agents[i];
        if (a.team === 'enemy' && this.elapsedTestSec < a.departureDelaySec) continue;
        for (let j = i + 1; j < this.agents.length; j++) {
          const b = this.agents[j];
          if (b.team === 'enemy' && this.elapsedTestSec < b.departureDelaySec) continue;
          const ox = a.x - b.x;
          const oz = a.z - b.z;
          const distSq = ox * ox + oz * oz;
          const minSep = Math.max(sepRadius, a.radius + b.radius);
          if (distSq < minSep * minSep) {
            const dist = Math.sqrt(distSq);
            let nx = 1;
            let nz = 0;
            if (dist > 0.001) {
              nx = ox / dist;
              nz = oz / dist;
            } else {
              const ang = (i * 1.7 + j * 0.9) % (Math.PI * 2);
              nx = Math.cos(ang);
              nz = Math.sin(ang);
            }
            const push = Math.min(0.45 * dt, (minSep - dist) * sepStrength * dt * 0.45);
            dispX[i] += nx * push;
            dispZ[i] += nz * push;
            dispX[j] -= nx * push;
            dispZ[j] -= nz * push;
          }
        }
      }
      const maxStepDisp = 1.4 * dt;
      for (let i = 0; i < this.agents.length; i++) {
        const dLen = Math.hypot(dispX[i], dispZ[i]);
        if (dLen > maxStepDisp && dLen > 0.0001) {
          dispX[i] = (dispX[i] / dLen) * maxStepDisp;
          dispZ[i] = (dispZ[i] / dLen) * maxStepDisp;
        }
        this.agents[i].x += dispX[i];
        this.agents[i].z += dispZ[i];
      }
    }

    // Clamp inside approach corridor & outside wall (allies stay anchored near forecourt until combat)
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i];
      const along = a.x * dx + a.z * dz;
      const across = a.x * rx + a.z * rz;
      const maxAlong =
        a.team === 'ally' && this.firstContactSec === null
          ? wallR + 1.45
          : m.spawnDistance + 30.0;
      const clampedAlong = THREE.MathUtils.clamp(along, wallR + 0.85, maxAlong);
      const clampedAcross = THREE.MathUtils.clamp(across, -approachHalfW, approachHalfW);
      a.x = dx * clampedAlong + rx * clampedAcross;
      a.z = dz * clampedAlong + rz * clampedAcross;
    }
  }

  private syncInstanceBuffers(): void {
    const count = Math.min(MAX_INSTANCES, this.agents.length);
    this.bodyMesh.count = count;
    this.headMesh.count = count;

    let heroRingIdx = 0;

    for (let i = 0; i < count; i++) {
      const a = this.agents[i];
      const bob = a.clashTimer > 0 ? Math.abs(Math.sin(a.clashTimer * 10)) * 0.09 : 0;

      // Guarantee >= 6px team-colored dot in Island-Overview zoom while keeping true 0.8/1.4/2.0 heights zoomed in
      const baseW = a.role === 'giant' ? 1.32 : a.role === 'hero' ? 1.15 : 1.0;
      const effectiveW = Math.max(baseW, this.minDotWorldWidth);
      const effectiveH = Math.max(a.height, this.minDotWorldWidth * 0.8);

      _dummy.position.set(a.x, bob, a.z);
      _dummy.rotation.set(0, a.yaw, 0);
      _dummy.scale.set(effectiveW, effectiveH, effectiveW);
      _dummy.updateMatrix();
      this.bodyMesh.setMatrixAt(i, _dummy.matrix);
      this.headMesh.setMatrixAt(i, _dummy.matrix);

      if (a.team === 'enemy') {
        _color.copy(
          a.role === 'giant' ? this.mats.teamRedAccent.color : this.mats.teamRed.color
        );
      } else {
        _color.copy(
          a.role === 'hero' ? this.mats.npcBeacon.color : this.mats.teamBlue.color
        );
      }
      this.bodyMesh.setColorAt(i, _color);

      if (a.role === 'hero') {
        _color.copy(this.mats.teamBlueAccent.color);
      } else if (a.team === 'enemy') {
        _color.copy(this.mats.rockWarm.color);
      } else {
        _color.copy(this.mats.courtyardFloor.color);
      }
      this.headMesh.setColorAt(i, _color);

      if (a.role === 'hero' && heroRingIdx < MAX_HERO_RINGS) {
        const ringScale = Math.max(1.25, this.minRingWorldScale);
        _dummy.position.set(a.x, 0.08, a.z);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.set(ringScale, 1, ringScale);
        _dummy.updateMatrix();
        this.heroRingMesh.setMatrixAt(heroRingIdx, _dummy.matrix);
        this.heroRingMesh.setColorAt(heroRingIdx, this.mats.npcBeacon.color);
        heroRingIdx++;
      }
    }

    this.heroRingMesh.count = heroRingIdx;
    this.bodyMesh.instanceMatrix.needsUpdate = true;
    this.headMesh.instanceMatrix.needsUpdate = true;
    this.heroRingMesh.instanceMatrix.needsUpdate = true;
    if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
    if (this.headMesh.instanceColor) this.headMesh.instanceColor.needsUpdate = true;
    if (this.heroRingMesh.instanceColor) this.heroRingMesh.instanceColor.needsUpdate = true;
  }

  public dispose(): void {
    this.clearCoverageBadges();
    for (const tex of this.covBadgeTexCache.values()) {
      tex.dispose();
    }
    this.covBadgeTexCache.clear();
    this.bodyGeo.dispose();
    this.headGeo.dispose();
    this.ringGeo.dispose();
    this.aoeRingGeo.dispose();
    this.aoeFillGeo.dispose();
    this.rangeUnitGeo.dispose();
    this.covRingGeo.dispose();
    this.covBadgeGeo.dispose();
    this.bodyMat.dispose();
    this.headMat.dispose();
    this.ringMat.dispose();
    this.aoeRingMat.dispose();
    this.aoeFillMat.dispose();
    this.centralRangeMat.dispose();
    this.towerRangeMat.dispose();
    this.heroRangeMat.dispose();
    this.covArcherMat.dispose();
    this.covCrossbowMat.dispose();
    this.covBallistaMat.dispose();
  }
}
