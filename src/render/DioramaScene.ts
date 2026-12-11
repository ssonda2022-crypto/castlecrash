import * as THREE from 'three';
import {
  PointerController,
  extractSelectionFromIntersect,
} from '../input/PointerController';
import { GAME_CONFIG } from '../sim/configLoader';
import { DERIVED_MAP } from '../sim/mapDerived';
import { sampleLanePathPosition } from '../sim/pathSampler';
import {
  DIRECTIONS,
  Direction,
  SimState,
  SlotSelection,
  TOWER_SLOTS_META,
  TeamId,
  isTowerSlotDisabled,
} from '../sim/types';
import { CombatVisualsManager } from './combatVisuals';
import {
  AoeEvaluationResult,
  DensityCombatEvent,
  DensityTempoStats,
  DensityTestConfig,
  DensityTestManager,
} from './densityTest';
import {
  COURTYARD_COORDS,
  CourtyardBuildingVisualType,
  IslandVisualRefs,
  TOWER_PAD_COORDS,
  TOWER_PAD_HEIGHTS,
  WallDamageStage,
  buildIslandDiorama,
} from './geometry';
import { LightingRig, ShadowQuality, createLightingRig } from './lighting';
import { PaletteMaterials, createPaletteMaterials } from './materials';

export type CameraViewMode = 'focus-blue' | 'focus-red';
export type ZoomStage = 'island' | 'direction' | 'closeup';

export interface ViewportInsets {
  top: number;
  right: number;
  bottom: number;
}

export interface ProjectedAnchor {
  x: number;
  y: number;
  visible: boolean;
}

export interface OverlayProjection {
  blueDirections: Record<Direction, ProjectedAnchor>;
  redDirections: Record<Direction, ProjectedAnchor>;
}

export interface RenderStats {
  fps: number;
  triangles: number;
  calls: number;
}

export interface DioramaCallbacks {
  onSelectSlot: (selection: SlotSelection | null) => void;
  onProjectionUpdate: (projection: OverlayProjection) => void;
  onRotationLockChange?: (locked: boolean) => void;
  onSwipeToggleIsland?: (dir: -1 | 1) => void;
  onManualCameraControl?: () => void;
  onCombatEvent?: (evt: DensityCombatEvent) => void;
  onContextLossChange?: (lost: boolean) => void;
}

const _vec3 = new THREE.Vector3();
const _targetPos = new THREE.Vector3();
const _camGoalPos = new THREE.Vector3();
const _ndcVec = new THREE.Vector2();

const ROTATION_DURATION_SEC = 0.4;
const ISLAND_SWITCH_DURATION_SEC = 0.5;

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function getLocalDirectionVec(dir: Direction): { x: number; z: number } {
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

function detectSoftwareWebGL(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export class DioramaScene {
  private readonly container: HTMLElement;
  private readonly callbacks: DioramaCallbacks;
  private readonly isSoftwareGl: boolean;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly mats: PaletteMaterials;
  private readonly lighting: LightingRig;
  private readonly blueIsland: IslandVisualRefs;
  private readonly redIsland: IslandVisualRefs;
  private readonly densityManager: DensityTestManager;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerController: PointerController;

  private frameId = 0;
  private disposed = false;
  private lastTimeMs = performance.now();
  private elapsedSec = 0;
  private simSpeed = 1.0;

  private fpsFrames = 0;
  private fpsAccumSec = 0;
  private currentFps = 60;

  private cameraMode: CameraViewMode = 'focus-blue';
  private focusedDirection: Direction | null = null;
  private zoomStage: ZoomStage = 'island';

  private rotationStep = 0;
  private currentIslandYaw = 0;
  private rotStartYaw = 0;
  private rotTargetYaw = 0;
  private rotElapsed = ROTATION_DURATION_SEC;
  private rotActive = false;

  private switchSlideElapsed = ISLAND_SWITCH_DURATION_SEC;
  private switchSlideFromX = 0;

  private panOffset = new THREE.Vector2(0, 0);
  private currentZoomDist = 110;
  private targetZoomDist = 110;
  private currentLookAt = new THREE.Vector3(0, 0, 0);
  private isPortrait = false;
  private width = 1280;
  private height = 720;
  private insets: ViewportInsets = { top: 120, right: 0, bottom: 0 };

  private simState: SimState;
  private selectedSlot: SlotSelection | null = null;
  private hoveredSlot: SlotSelection | null = null;

  private pathTestActive = false;
  private pathTestDir: Direction = 'N';
  private pathTestProgress = 0;
  private courtyardPreviewShowcase = false;
  private trackCombatCentroid = true;

  private readonly combatVisuals: Record<TeamId, CombatVisualsManager>;

  constructor(
    container: HTMLElement,
    initialSimState: SimState,
    initialShadowQuality: ShadowQuality,
    callbacks: DioramaCallbacks
  ) {
    this.container = container;
    this.simState = initialSimState;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.width = Math.max(1, container.clientWidth);
    this.height = Math.max(1, container.clientHeight);
    this.isPortrait = this.width < this.height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setPixelRatio(
      this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2)
    );
    this.renderer.setSize(this.width, this.height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    const camCfg = GAME_CONFIG.art.camera;
    this.camera = new THREE.PerspectiveCamera(
      camCfg.fov,
      this.width / this.height,
      camCfg.near,
      camCfg.far
    );

    const initShadowSize =
      initialShadowQuality === 'high'
        ? 2048
        : initialShadowQuality === 'medium'
        ? 1024
        : 512;

    this.lighting = createLightingRig(
      this.scene,
      this.isSoftwareGl,
      initShadowSize
    );
    this.mats = createPaletteMaterials();

    this.blueIsland = buildIslandDiorama('blue', this.mats);
    this.redIsland = buildIslandDiorama('red', this.mats);
    this.blueIsland.root.position.set(0, 0, 0);
    this.redIsland.root.position.set(0, 0, 0);
    this.scene.add(this.blueIsland.root);
    this.scene.add(this.redIsland.root);

    this.densityManager = new DensityTestManager(this.mats);
    this.blueIsland.root.add(this.densityManager.group);

    this.combatVisuals = {
      blue: new CombatVisualsManager('blue', this.mats),
      red: new CombatVisualsManager('red', this.mats),
    };
    this.blueIsland.root.add(this.combatVisuals.blue.group);
    this.redIsland.root.add(this.combatVisuals.red.group);

    this.applyIslandVisibility();
    this.applyCameraViewOffset();
    this.targetZoomDist = this.getPresetDist('island');
    this.currentZoomDist = this.targetZoomDist;
    this.snapCameraToTarget();

    this.raycaster.layers.set(1);

    this.pointerController = new PointerController(this.renderer.domElement, {
      onPan: (dx, dy) => this.handlePan(dx, dy),
      onZoom: (factor) => this.handleZoom(factor),
      onClickRay: (nx, ny) => this.handleClickRay(nx, ny),
      onHoverRay: (nx, ny) => this.handleHoverRay(nx, ny),
      onSwipeHorizontal: (dir) => {
        if (!this.rotActive) {
          this.callbacks.onSwipeToggleIsland?.(dir);
        }
      },
    });

    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored);

    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    this.startLoop();
  }

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.callbacks.onContextLossChange?.(true);
  };

  private onContextRestored = (): void => {
    this.callbacks.onContextLossChange?.(false);
  };

  public getRenderStats(): RenderStats {
    return {
      fps: this.currentFps,
      triangles: this.renderer.info.render.triangles,
      calls: this.renderer.info.render.calls,
    };
  }

  public isRotationLocked(): boolean {
    return this.rotActive;
  }

  public setSimSpeed(speed: number): void {
    this.simSpeed = Math.max(0, speed);
  }

  public setDensityTestConfig(config: DensityTestConfig): void {
    this.densityManager.setConfig(config);
  }

  public restartDensityFormation(): void {
    this.densityManager.restartFormation();
  }

  public getDensityCounts(): Record<Direction, { ally: number; enemy: number }> {
    return this.densityManager.getCountsByDirection();
  }

  public getDensityTempoStats(): DensityTempoStats {
    return this.densityManager.getTempoStats();
  }

  public evaluateDensityAoeHits(): AoeEvaluationResult {
    return this.densityManager.evaluateAoeHits();
  }

  private applyIslandVisibility(): void {
    const showBlue = this.cameraMode === 'focus-blue';
    this.blueIsland.root.visible = showBlue;
    this.redIsland.root.visible = !showBlue;
  }

  public setViewportInsets(insets: ViewportInsets): void {
    const next: ViewportInsets = {
      top: Math.max(0, insets.top),
      right: Math.max(0, insets.right),
      bottom: Math.max(0, insets.bottom),
    };
    if (
      Math.abs(next.top - this.insets.top) < 1 &&
      Math.abs(next.right - this.insets.right) < 1 &&
      Math.abs(next.bottom - this.insets.bottom) < 1
    ) {
      return;
    }
    this.insets = next;
    this.applyCameraViewOffset();
  }

  private applyCameraViewOffset(): void {
    this.camera.aspect = this.width / this.height;
    const right = !this.isPortrait ? this.insets.right : 0;
    const bottom = this.isPortrait ? this.insets.bottom : 0;
    const top = this.insets.top;

    const offsetX = right * 0.5;
    const offsetY = -(top - bottom) * 0.5;

    if (
      (Math.abs(offsetX) > 0.5 || Math.abs(offsetY) > 0.5) &&
      this.width > right + 160 &&
      this.height > top + bottom + 160
    ) {
      this.camera.setViewOffset(
        this.width,
        this.height,
        offsetX,
        offsetY,
        this.width,
        this.height
      );
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.updateProjectionMatrix();
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.isPortrait = this.width < this.height;
    this.renderer.setSize(this.width, this.height);
    this.applyCameraViewOffset();
    this.clampZoomDist();
  }

  public setSimState(state: SimState): void {
    this.simState = state;
  }

  public setSelectedSlot(selection: SlotSelection | null): void {
    this.selectedSlot = selection;
  }

  public setCameraMode(mode: CameraViewMode, resetPanZoom = true): void {
    const changed = this.cameraMode !== mode;
    this.cameraMode = mode;
    this.applyIslandVisibility();

    if (changed) {
      this.switchSlideElapsed = 0;
      this.switchSlideFromX = mode === 'focus-red' ? -24 : 24;
      this.focusedDirection = null;
      this.zoomStage = 'island';
    }

    if (resetPanZoom) {
      this.panOffset.set(0, 0);
      this.targetZoomDist = this.getPresetDist(this.zoomStage);
    }
    this.applyCameraViewOffset();
  }

  public setFocusedDirection(dir: Direction | null, stage?: ZoomStage): void {
    this.focusedDirection = dir;
    if (dir === null) {
      this.zoomStage = 'island';
    } else {
      this.zoomStage = stage ?? 'direction';
    }
    this.panOffset.set(0, 0);
    this.targetZoomDist = this.getPresetDist(this.zoomStage);
  }

  public setZoomStage(stage: ZoomStage, fallbackDir: Direction = 'N'): void {
    this.zoomStage = stage;
    if (stage === 'island') {
      this.focusedDirection = null;
    } else if (!this.focusedDirection) {
      this.focusedDirection = fallbackDir;
    }
    this.panOffset.set(0, 0);
    this.targetZoomDist = this.getPresetDist(stage);
  }

  public zoomStepContinuous(factor: number): void {
    this.handleZoom(factor);
  }

  public setRotationStep(step: number, immediate = false): boolean {
    if (!immediate && this.rotActive) return false;
    this.rotationStep = step;
    const targetYaw = -step * (Math.PI / 2);
    if (immediate) {
      this.currentIslandYaw = targetYaw;
      this.rotStartYaw = targetYaw;
      this.rotTargetYaw = targetYaw;
      this.rotElapsed = ROTATION_DURATION_SEC;
      this.rotActive = false;
      this.blueIsland.root.rotation.y = targetYaw;
      this.redIsland.root.rotation.y = targetYaw;
      this.callbacks.onRotationLockChange?.(false);
      return true;
    }
    if (Math.abs(targetYaw - this.currentIslandYaw) < 0.0001) return true;
    this.rotStartYaw = this.currentIslandYaw;
    this.rotTargetYaw = targetYaw;
    this.rotElapsed = 0;
    this.rotActive = true;
    this.callbacks.onRotationLockChange?.(true);
    return true;
  }

  public setShadowQuality(quality: ShadowQuality): void {
    this.lighting.setShadowQuality(quality, this.isSoftwareGl);
  }

  public triggerPathTest(direction: Direction): void {
    this.pathTestDir = direction;
    this.pathTestProgress = 0;
    this.pathTestActive = true;
  }

  public setCourtyardPreviewShowcase(enabled: boolean): void {
    this.courtyardPreviewShowcase = enabled;
  }

  public setTrackCombatCentroid(enabled: boolean): void {
    this.trackCombatCentroid = enabled;
  }

  private getUsableCameraMetrics() {
    const pitchRad = THREE.MathUtils.degToRad(GAME_CONFIG.art.camera.pitchDeg);
    const sinP = Math.sin(pitchRad);
    const cosP = Math.cos(pitchRad);
    const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(GAME_CONFIG.art.camera.fov * 0.5));
    const right = !this.isPortrait ? this.insets.right : 0;
    const bottom = this.isPortrait ? this.insets.bottom : 0;
    const top = this.insets.top;
    const usableW = Math.max(240, this.width - right);
    const usableH = Math.max(200, this.height - top - bottom);
    return {
      sinP,
      cosP,
      tanHalfFov,
      usableWidthFraction: usableW / Math.max(1, this.width),
      usableHeightFraction: usableH / Math.max(1, this.height),
      fullAspect: this.width / Math.max(1, this.height),
    };
  }

  private getMinMaxZoomDistances(): { minDist: number; maxDist: number } {
    const m = this.getUsableCameraMetrics();
    // Max zoom-in: hero (1.4m) = ~15% of screen height
    const heroMaxFraction = 0.15;
    const minDist =
      (DERIVED_MAP.unitHeights.hero * m.cosP) /
      (2 * m.tanHalfFov * heroMaxFraction);

    // Max zoom-out: entire island fits cleanly inside unobstructed canvas
    const r = DERIVED_MAP.islandRadius + 2.5;
    const distW = r / (m.tanHalfFov * m.fullAspect * m.usableWidthFraction);
    const distH = (r * m.sinP + 3.2) / (m.tanHalfFov * m.usableHeightFraction);
    const maxDist = Math.max(96, distW, distH);
    return { minDist: Math.max(12.0, minDist), maxDist };
  }

  private getPresetDist(stage: ZoomStage): number {
    const m = this.getUsableCameraMetrics();
    const { minDist, maxDist } = this.getMinMaxZoomDistances();

    if (stage === 'island') {
      return maxDist;
    }

    if (stage === 'closeup') {
      // Closeup: ~half of a castle face, ensuring soldier (0.8m) >= 45px on screen
      const maxDistFor45Px =
        (this.height * DERIVED_MAP.unitHeights.soldier * m.cosP) /
        (2 * 46 * m.tanHalfFov);
      const halfFaceW = Math.max(11.0, DERIVED_MAP.wallWidth * 0.54);
      const distHalfFace =
        (halfFaceW * 0.5) / (m.tanHalfFov * m.fullAspect * m.usableWidthFraction);
      return THREE.MathUtils.clamp(
        Math.min(distHalfFace, maxDistFor45Px),
        minDist,
        maxDist
      );
    }

    // 'direction': frames one full wall face + entire approach corridor
    const dir = this.focusedDirection ?? 'N';
    const dirWorld = this.getRotatedDirectionWorld(dir);
    const corridorLen = DERIVED_MAP.approachLength + 4.2;
    const corridorWidth = DERIVED_MAP.approachWidth + 2.8;
    const spanX =
      Math.abs(dirWorld.x) * corridorLen + Math.abs(dirWorld.z) * corridorWidth;
    const spanZ =
      Math.abs(dirWorld.z) * corridorLen + Math.abs(dirWorld.x) * corridorWidth;
    const distW =
      (spanX * 0.5) / (m.tanHalfFov * m.fullAspect * m.usableWidthFraction);
    const distH =
      (spanZ * 0.5 * m.sinP + 2.8) / (m.tanHalfFov * m.usableHeightFraction);
    return THREE.MathUtils.clamp(Math.max(48, distW, distH), minDist, maxDist);
  }

  private clampZoomDist(): void {
    const { minDist, maxDist } = this.getMinMaxZoomDistances();
    this.targetZoomDist = THREE.MathUtils.clamp(this.targetZoomDist, minDist, maxDist);
  }

  private getRotatedDirectionWorld(dir: Direction): { x: number; z: number } {
    const local = getLocalDirectionVec(dir);
    const cosY = Math.cos(this.currentIslandYaw);
    const sinY = Math.sin(this.currentIslandYaw);
    return {
      x: local.x * cosY + local.z * sinY,
      z: -local.x * sinY + local.z * cosY,
    };
  }

  private getCameraPresetTargetAndOffset(): {
    target: THREE.Vector3;
    offset: THREE.Vector3;
  } {
    this.clampZoomDist();
    const m = this.getUsableCameraMetrics();
    const dist = this.currentZoomDist;

    let baseX = 0;
    let baseZ = 0;
    if (this.focusedDirection !== null && this.zoomStage !== 'island') {
      const dirWorld = this.getRotatedDirectionWorld(this.focusedDirection);
      const midDist =
        this.zoomStage === 'closeup'
          ? DERIVED_MAP.wallDistance + 2.8
          : (DERIVED_MAP.wallDistance + DERIVED_MAP.spawnDistance) * 0.5;
      baseX = dirWorld.x * midDist;
      baseZ = dirWorld.z * midDist;

      // Smoothly track centroid of fighting units when zoomed in (direction / closeup)
      if (this.trackCombatCentroid && this.simState.phase === 'COMBAT') {
        const activeTeam: TeamId = this.cameraMode === 'focus-blue' ? 'blue' : 'red';
        const units = this.simState.players[activeTeam].units;
        const dirUnits = units.filter(
          (u) => u.spawned && u.hp > 0 && u.direction === this.focusedDirection
        );
        const fighting = dirUnits.filter(
          (u) =>
            u.state === 'ENGAGING_UNIT' ||
            u.state === 'ATTACKING_WALL' ||
            u.state === 'BREACHING_TO_KEEP' ||
            u.state === 'ATTACKING_KEEP'
        );
        const sampleList = fighting.length > 0 ? fighting : dirUnits;
        if (sampleList.length > 0) {
          let sx = 0;
          let sz = 0;
          for (let i = 0; i < sampleList.length; i++) {
            sx += sampleList[i].x;
            sz += sampleList[i].z;
          }
          const lx = sx / sampleList.length;
          const lz = sz / sampleList.length;
          const cosY = Math.cos(this.currentIslandYaw);
          const sinY = Math.sin(this.currentIslandYaw);
          const wx = lx * cosY + lz * sinY;
          const wz = -lx * sinY + lz * cosY;
          const blend = this.zoomStage === 'closeup' ? 0.72 : 0.42;
          baseX = THREE.MathUtils.lerp(baseX, wx, blend);
          baseZ = THREE.MathUtils.lerp(baseZ, wz, blend);
        }
      }
    }

    return {
      target: new THREE.Vector3(baseX, 0.5, baseZ),
      offset: new THREE.Vector3(0, dist * m.sinP, dist * m.cosP),
    };
  }

  private snapCameraToTarget(): void {
    const { target, offset } = this.getCameraPresetTargetAndOffset();
    this.currentLookAt.copy(target);
    this.camera.position.copy(target).add(offset);
    this.camera.lookAt(this.currentLookAt);
  }

  private handlePan(dxScreen: number, dyScreen: number): void {
    if (this.rotActive) return;
    this.callbacks.onManualCameraControl?.();
    const speed = Math.max(0.018, this.currentZoomDist * 0.0012);
    this.panOffset.x -= dxScreen * speed;
    this.panOffset.y -= dyScreen * speed;

    // Clamp lookAt strictly inside active island radius (never drift off-island or into sky)
    const baseTarget = this.getCameraPresetTargetAndOffset().target;
    const wx = baseTarget.x + this.panOffset.x;
    const wz = baseTarget.z + this.panOffset.y;
    const maxR = DERIVED_MAP.islandRadius * 0.86;
    const len = Math.hypot(wx, wz);
    if (len > maxR && len > 0.001) {
      const clampedX = (wx / len) * maxR;
      const clampedZ = (wz / len) * maxR;
      this.panOffset.x = clampedX - baseTarget.x;
      this.panOffset.y = clampedZ - baseTarget.z;
    }
  }

  private handleZoom(factor: number): void {
    this.callbacks.onManualCameraControl?.();
    this.targetZoomDist *= factor;
    this.clampZoomDist();

    // Update zoomStage label softly to match continuous zoom distance without snapping
    const dIsland = this.getPresetDist('island');
    const dClose = this.getPresetDist('closeup');
    const dDir = this.getPresetDist('direction');
    if (this.targetZoomDist >= (dIsland + dDir) * 0.5) {
      this.zoomStage = 'island';
    } else if (this.targetZoomDist <= (dDir + dClose) * 0.5) {
      if (!this.focusedDirection) this.focusedDirection = 'N';
      this.zoomStage = 'closeup';
    } else {
      if (!this.focusedDirection) this.focusedDirection = 'N';
      this.zoomStage = 'direction';
    }
  }

  private handleClickRay(ndcX: number, ndcY: number): void {
    if (this.rotActive) return;
    _ndcVec.set(ndcX, ndcY);
    this.raycaster.setFromCamera(_ndcVec, this.camera);
    const activeRoot =
      this.cameraMode === 'focus-blue' ? this.blueIsland.root : this.redIsland.root;
    const hits = this.raycaster.intersectObjects([activeRoot], true);
    const selection = extractSelectionFromIntersect(hits);
    this.callbacks.onSelectSlot(selection);
  }

  private handleHoverRay(ndcX: number, ndcY: number): void {
    if (this.rotActive) return;
    _ndcVec.set(ndcX, ndcY);
    this.raycaster.setFromCamera(_ndcVec, this.camera);
    const activeRoot =
      this.cameraMode === 'focus-blue' ? this.blueIsland.root : this.redIsland.root;
    const hits = this.raycaster.intersectObjects([activeRoot], true);
    this.hoveredSlot = extractSelectionFromIntersect(hits);
    this.renderer.domElement.style.cursor = this.hoveredSlot ? 'pointer' : 'grab';
  }

  private slotsEqual(a: SlotSelection | null, b: SlotSelection | null): boolean {
    if (!a || !b) return false;
    return a.team === b.team && a.kind === b.kind && a.index === b.index;
  }

  private updateIslandVisuals(
    island: IslandVisualRefs,
    team: TeamId,
    dt: number
  ): void {
    if (!island.root.visible) return;

    const player = this.simState.players[team];

    island.root.rotation.y = this.currentIslandYaw;

    island.flagMesh.position.y = island.flagBaseY + Math.sin(this.elapsedSec * 2.6) * 0.05;
    island.flagMesh.rotation.y = Math.sin(this.elapsedSec * 3.1) * 0.14;
    for (let i = 0; i < island.windmillBlades.length; i++) {
      island.windmillBlades[i].rotation.z += dt * (i === 0 ? 0.65 : -0.55);
    }

    for (const dir of DIRECTIONS) {
      const wallState = player.walls[dir];
      const wallVis = island.walls[dir];
      const ratio = wallState.maxHp > 0 ? wallState.hp / wallState.maxHp : 0;

      const stage: WallDamageStage =
        wallState.breached || ratio <= 0
          ? 'breached'
          : ratio < 0.35
          ? 'critical'
          : ratio < 0.7
          ? 'damaged'
          : 'intact';

      for (const st of ['intact', 'damaged', 'critical', 'breached'] as const) {
        wallVis.stageGroups[st].visible = st === stage;
      }
      wallVis.flagMesh.visible = stage !== 'breached';
      if (wallVis.flagMesh.visible) {
        wallVis.flagMesh.rotation.y =
          Math.sin(this.elapsedSec * 3.3 + dir.charCodeAt(0)) * 0.15;
      }

      // Wall hit shake on recent attack impact (tangential local X offset preserving z = -WALL_DISTANCE)
      const hitAt = player.wallLastHitAt[dir];
      const hitAge =
        hitAt !== undefined ? player.combatStats.combatElapsedSec - hitAt : 99;
      if (hitAge >= 0 && hitAge < 0.18 && !wallState.breached) {
        const amp = Math.sin(this.elapsedSec * 70) * 0.14 * (1 - hitAge / 0.18);
        wallVis.group.position.set(
          wallVis.baseLocalPos.x + amp,
          wallVis.baseLocalPos.y,
          wallVis.baseLocalPos.z
        );
      } else {
        wallVis.group.position.copy(wallVis.baseLocalPos);
      }

      const isNpcIncoming = this.simState.nextNpcWave.directions.includes(dir);
      const beacon = island.npcIncomingBeacons[dir];
      beacon.visible = isNpcIncoming;
      if (isNpcIncoming) {
        beacon.position.y = 1.05 + Math.sin(this.elapsedSec * 3.5) * 0.2;
      }
    }

    const isBuildPhase = this.simState.phase === 'BUILD';
    TOWER_SLOTS_META.forEach((_, idx) => {
      const slotId: SlotSelection = {
        team,
        kind: 'TOWER_SLOT',
        index: idx,
      };
      const disabled = isTowerSlotDisabled(player, idx);
      const isSelected = this.slotsEqual(this.selectedSlot, slotId);
      const isHovered = isBuildPhase && this.slotsEqual(this.hoveredSlot, slotId);
      const padColor = isSelected
        ? this.mats.slotPadSelected.color
        : disabled
        ? this.mats.slotPadDisabled.color
        : isHovered
        ? this.mats.slotPadHover.color
        : this.mats.rockLight.color;
      island.towerPadsInstanced.setColorAt(idx, padColor);
    });
    if (island.towerPadsInstanced.instanceColor) {
      island.towerPadsInstanced.instanceColor.needsUpdate = true;
    }

    const showcaseTypes: readonly CourtyardBuildingVisualType[] = [
      'barracks',
      'barracks',
      'barracks',
      'barracks',
      'researchLab',
      'repairCenter',
      'barracks',
      'barracks',
    ];
    const buildingTypes: readonly CourtyardBuildingVisualType[] = [
      'barracks',
      'researchLab',
      'repairCenter',
    ];

    COURTYARD_COORDS.forEach((_, idx) => {
      const slotId: SlotSelection = {
        team,
        kind: 'COURTYARD_SLOT',
        index: idx,
      };
      const isSelected = this.slotsEqual(this.selectedSlot, slotId);
      const isHovered = isBuildPhase && this.slotsEqual(this.hoveredSlot, slotId);
      const padColor = isSelected
        ? this.mats.slotPadSelected.color
        : isHovered
        ? this.mats.slotPadHover.color
        : this.mats.rockLight.color;
      island.courtyardPadsInstanced.setColorAt(idx, padColor);

      const simType = player.courtyardSlots[idx]?.buildingType ?? null;
      const activeType: CourtyardBuildingVisualType | null =
        simType && (buildingTypes as readonly string[]).includes(simType)
          ? (simType as CourtyardBuildingVisualType)
          : this.courtyardPreviewShowcase
          ? showcaseTypes[idx % showcaseTypes.length]
          : null;

      const slotVis = island.courtyardSlots[idx];
      if (slotVis) {
        for (const bType of buildingTypes) {
          slotVis.models[bType].visible = activeType === bType;
        }
      }
    });
    if (island.courtyardPadsInstanced.instanceColor) {
      island.courtyardPadsInstanced.instanceColor.needsUpdate = true;
    }

    if (this.selectedSlot && this.selectedSlot.team === team) {
      island.selectionRing.visible = true;
      island.selectionRing.rotation.y = this.elapsedSec * 1.4;
      if (this.selectedSlot.kind === 'TOWER_SLOT') {
        const [px, pz] = TOWER_PAD_COORDS[this.selectedSlot.index];
        const py = TOWER_PAD_HEIGHTS[this.selectedSlot.index] ?? 2.22;
        island.selectionRing.position.set(px, py + 0.1, pz);
      } else {
        const [cx, cz] = COURTYARD_COORDS[this.selectedSlot.index];
        island.selectionRing.position.set(cx, 0.24, cz);
      }
    } else {
      island.selectionRing.visible = false;
    }

    if (team === 'blue') {
      for (let i = 0; i < island.pathTestMarkers.length; i++) {
        const marker = island.pathTestMarkers[i];
        if (!this.pathTestActive) {
          marker.visible = false;
        } else {
          marker.visible = true;
          const pt = sampleLanePathPosition(this.pathTestDir, this.pathTestProgress, i);
          marker.position.set(pt.x, 0.08, pt.z);
        }
      }
    }

    // Step 2-B detailed instanced combat visuals, 8 temporary archer towers, projectiles, coins & dust
    this.combatVisuals[team].update(
      player,
      this.camera,
      island.root.position,
      this.currentIslandYaw,
      dt,
      this.elapsedSec
    );
  }

  private projectObjectToScreen(obj: THREE.Object3D): ProjectedAnchor {
    obj.getWorldPosition(_vec3);
    _vec3.project(this.camera);
    const inFront = _vec3.z >= -1 && _vec3.z <= 1;
    return {
      x: ((_vec3.x + 1) / 2) * this.width,
      y: ((-_vec3.y + 1) / 2) * this.height,
      visible: inFront,
    };
  }

  private emitProjections(): void {
    const blueDirections = {} as Record<Direction, ProjectedAnchor>;
    const redDirections = {} as Record<Direction, ProjectedAnchor>;
    const showBlue = this.cameraMode === 'focus-blue';

    for (const dir of DIRECTIONS) {
      blueDirections[dir] = showBlue
        ? this.projectObjectToScreen(this.blueIsland.directionAnchors[dir])
        : { x: 0, y: 0, visible: false };
      redDirections[dir] = !showBlue
        ? this.projectObjectToScreen(this.redIsland.directionAnchors[dir])
        : { x: 0, y: 0, visible: false };
    }

    this.callbacks.onProjectionUpdate({
      blueDirections,
      redDirections,
    });
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const status = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (status === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private startLoop(): void {
    const tick = () => {
      if (this.disposed) return;

      const now = performance.now();
      const rawDt = Math.min(0.1, Math.max(0.001, (now - this.lastTimeMs) / 1000));
      this.lastTimeMs = now;
      this.elapsedSec += rawDt;
      const simDt = rawDt * this.simSpeed;

      this.fpsFrames += 1;
      this.fpsAccumSec += rawDt;
      if (this.fpsAccumSec >= 0.4) {
        this.currentFps = Math.round(this.fpsFrames / this.fpsAccumSec);
        this.fpsFrames = 0;
        this.fpsAccumSec = 0;
      }

      if (this.pathTestActive && simDt > 0) {
        this.pathTestProgress += simDt * 0.22;
        if (this.pathTestProgress >= 1) {
          this.pathTestActive = false;
          this.pathTestProgress = 0;
        }
      }

      if (this.rotActive) {
        this.rotElapsed = Math.min(ROTATION_DURATION_SEC, this.rotElapsed + rawDt);
        const t = easeInOutCubic(this.rotElapsed / ROTATION_DURATION_SEC);
        this.currentIslandYaw = THREE.MathUtils.lerp(
          this.rotStartYaw,
          this.rotTargetYaw,
          t
        );
        if (this.rotElapsed >= ROTATION_DURATION_SEC) {
          this.currentIslandYaw = this.rotTargetYaw;
          this.rotActive = false;
          this.callbacks.onRotationLockChange?.(false);
        }
      }

      let slideX = 0;
      if (this.switchSlideElapsed < ISLAND_SWITCH_DURATION_SEC) {
        this.switchSlideElapsed = Math.min(
          ISLAND_SWITCH_DURATION_SEC,
          this.switchSlideElapsed + rawDt
        );
        const t = easeInOutCubic(this.switchSlideElapsed / ISLAND_SWITCH_DURATION_SEC);
        slideX = THREE.MathUtils.lerp(this.switchSlideFromX, 0, t);
      }

      // Smoothly damp continuous zoom distance even when paused
      this.currentZoomDist = THREE.MathUtils.damp(
        this.currentZoomDist,
        this.targetZoomDist,
        10.0,
        rawDt
      );

      // Enforce >= 6px team dot & hero ring visibility even in Island-Overview zoom
      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(GAME_CONFIG.art.camera.fov * 0.5));
      const worldPerPx = (2 * this.currentZoomDist * tanHalfFov) / Math.max(1, this.height);
      this.densityManager.setMinimumScreenSizes(6.5 * worldPerPx, 9.0 * worldPerPx);

      this.densityManager.update(simDt, (evt) => {
        this.callbacks.onCombatEvent?.(evt);
      });

      this.updateIslandVisuals(this.blueIsland, 'blue', simDt);
      this.updateIslandVisuals(this.redIsland, 'red', simDt);

      const { target, offset } = this.getCameraPresetTargetAndOffset();
      let goalX = target.x + this.panOffset.x;
      let goalZ = target.z + this.panOffset.y;
      const maxR = DERIVED_MAP.islandRadius * 0.86;
      const len = Math.hypot(goalX, goalZ);
      if (len > maxR && len > 0.001) {
        goalX = (goalX / len) * maxR;
        goalZ = (goalZ / len) * maxR;
      }

      _targetPos.set(goalX + slideX, target.y, goalZ);
      this.currentLookAt.x = THREE.MathUtils.damp(this.currentLookAt.x, _targetPos.x, 9.0, rawDt);
      this.currentLookAt.y = THREE.MathUtils.damp(this.currentLookAt.y, _targetPos.y, 9.0, rawDt);
      this.currentLookAt.z = THREE.MathUtils.damp(this.currentLookAt.z, _targetPos.z, 9.0, rawDt);

      _camGoalPos.copy(this.currentLookAt).add(offset);
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, _camGoalPos.x, 9.0, rawDt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, _camGoalPos.y, 9.0, rawDt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, _camGoalPos.z, 9.0, rawDt);
      this.camera.lookAt(this.currentLookAt);

      const nightBlend = this.lighting.update(
        this.simState.timeOfDay,
        rawDt,
        target,
        false
      );
      this.mats.updateDayNight(nightBlend);

      this.renderer.render(this.scene, this.camera);
      this.emitProjections();

      if (this.isSoftwareGl) {
        this.afterDraw(tick);
      } else {
        this.frameId = requestAnimationFrame(tick);
      }
    };

    if (this.isSoftwareGl) {
      this.afterDraw(tick);
    } else {
      this.frameId = requestAnimationFrame(tick);
    }
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    this.pointerController.dispose();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.densityManager.dispose();
    this.combatVisuals.blue.dispose();
    this.combatVisuals.red.dispose();
    for (const g of this.blueIsland.disposables) g.dispose();
    for (const g of this.redIsland.disposables) g.dispose();
    this.lighting.dispose();
    this.mats.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
