import * as THREE from 'three';
import { GAME_CONFIG } from '../sim/configLoader';
import {
  DERIVED_MAP,
  PERIMETER_TOWER_COORDS,
  PERIMETER_TOWER_HEIGHTS,
} from '../sim/mapDerived';
import { DIRECTIONS, Direction, PlayerState, isTowerSlotDisabled } from '../sim/types';
import { PaletteMaterials } from './materials';

const MAX_UNITS_VISUAL = 200;
const MAX_COIN_PARTICLES = 120;
const MAX_DUST_PARTICLES = 140;
const MAX_SHOT_LINES = 32;

const _dummy = new THREE.Object3D();
const _weaponDummy = new THREE.Object3D();
const _hpDummy = new THREE.Object3D();
const _color = new THREE.Color();
const _whiteColor = new THREE.Color(1, 1, 1);
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _targetWorld = new THREE.Vector3();

interface CoinParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  duration: number;
}

interface DustParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  duration: number;
}

interface VisualShotTrace {
  id: number;
  fromX: number;
  fromY: number;
  fromZ: number;
  toX: number;
  toY: number;
  toZ: number;
  age: number;
  duration: number;
}

function getWallDirVec(dir: Direction): { dx: number; dz: number; rx: number; rz: number } {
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

export class CombatVisualsManager {
  public readonly group = new THREE.Group();

  private readonly mats: PaletteMaterials;
  private readonly disposables: THREE.BufferGeometry[] = [];
  private readonly disposableMats: THREE.Material[] = [];

  // Soldier 5-part instanced rig (Body + Big Head + Shield + Hilt + Blade)
  private readonly bodyMesh: THREE.InstancedMesh;
  private readonly headMesh: THREE.InstancedMesh;
  private readonly shieldMesh: THREE.InstancedMesh;
  private readonly hiltMesh: THREE.InstancedMesh;
  private readonly bladeMesh: THREE.InstancedMesh;
  private readonly soldierMat: THREE.MeshLambertMaterial;

  // Damaged-only HP bars (background + fill)
  private readonly hpBgMesh: THREE.InstancedMesh;
  private readonly hpFillMesh: THREE.InstancedMesh;
  private readonly hpBarMat: THREE.MeshLambertMaterial;

  // Temporary 8 archer towers
  private readonly towerGroups: THREE.Group[] = [];
  private readonly towerRoofMeshes: THREE.Mesh[] = [];
  private readonly towerActiveRoofMat: THREE.MeshLambertMaterial;
  private readonly towerDisabledMat: THREE.MeshLambertMaterial;

  // Thin line projectiles
  private readonly shotLineGeo: THREE.BufferGeometry;
  private readonly shotLinePositions: Float32Array;
  private readonly shotLineMesh: THREE.LineSegments;
  private readonly shotTraces: VisualShotTrace[] = [];
  private readonly seenShotIds = new Set<number>();

  // Gold coin burst Points (no texture)
  private readonly coinGeo: THREE.BufferGeometry;
  private readonly coinPositions: Float32Array;
  private readonly coinPoints: THREE.Points;
  private readonly coinPool: CoinParticle[] = [];
  private readonly seenDeathIds = new Set<number>();

  // Wall hit dust Points (no texture)
  private readonly dustGeo: THREE.BufferGeometry;
  private readonly dustPositions: Float32Array;
  private readonly dustPoints: THREE.Points;
  private readonly dustPool: DustParticle[] = [];
  private readonly lastWallHitSeen: Partial<Record<Direction, number>> = {};

  private readonly allyBodyColor: THREE.Color;
  private readonly enemyBodyColor: THREE.Color;
  private readonly allyHeadColor: THREE.Color;
  private readonly enemyHeadColor: THREE.Color;
  private readonly shieldAllyColor: THREE.Color;
  private readonly shieldEnemyColor: THREE.Color;
  private readonly weaponSteelColor: THREE.Color;
  private readonly hiltWoodColor: THREE.Color;
  private readonly hpBgColor: THREE.Color;
  private readonly hpAllyColor: THREE.Color;
  private readonly hpEnemyColor: THREE.Color;

  private particleRngSeed = 7919;

  constructor(team: 'blue' | 'red', mats: PaletteMaterials) {
    this.mats = mats;
    const day = GAME_CONFIG.art.day;

    this.allyBodyColor = new THREE.Color(day.teamBlue);
    this.enemyBodyColor = new THREE.Color(day.teamRed);
    this.allyHeadColor = new THREE.Color(day.courtyardFloor);
    this.enemyHeadColor = new THREE.Color(day.rockWarm);
    this.shieldAllyColor = new THREE.Color(day.teamBlueAccent);
    this.shieldEnemyColor = new THREE.Color(day.teamRedAccent);
    this.weaponSteelColor = new THREE.Color(day.rockLight);
    this.hiltWoodColor = new THREE.Color(day.wood);
    this.hpBgColor = new THREE.Color(day.rockShade);
    this.hpAllyColor = new THREE.Color(day.teamBlueAccent);
    this.hpEnemyColor = new THREE.Color(day.teamRedAccent);

    // 1. Soldier Instanced Rig (unit height ~0.82m)
    const bodyGeo = new THREE.BoxGeometry(0.46, 0.44, 0.34);
    bodyGeo.translate(0, 0.22, 0);
    const headGeo = new THREE.SphereGeometry(0.24, 6, 4);
    headGeo.translate(0, 0.62, 0);
    const shieldGeo = new THREE.BoxGeometry(0.1, 0.32, 0.26);
    shieldGeo.translate(-0.29, 0.27, 0.08);
    const hiltGeo = new THREE.BoxGeometry(0.18, 0.07, 0.09);
    hiltGeo.translate(0.29, 0.26, 0.22);
    const bladeGeo = new THREE.BoxGeometry(0.06, 0.08, 0.42);
    bladeGeo.translate(0.29, 0.27, 0.44);

    this.disposables.push(bodyGeo, headGeo, shieldGeo, hiltGeo, bladeGeo);

    this.soldierMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      flatShading: true,
    });
    this.disposableMats.push(this.soldierMat);

    const makeInstanced = (geo: THREE.BufferGeometry) => {
      const mesh = new THREE.InstancedMesh(geo, this.soldierMat, MAX_UNITS_VISUAL);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.count = 0;
      return mesh;
    };

    this.bodyMesh = makeInstanced(bodyGeo);
    this.headMesh = makeInstanced(headGeo);
    this.shieldMesh = makeInstanced(shieldGeo);
    this.hiltMesh = makeInstanced(hiltGeo);
    this.bladeMesh = makeInstanced(bladeGeo);
    this.group.add(
      this.bodyMesh,
      this.headMesh,
      this.shieldMesh,
      this.hiltMesh,
      this.bladeMesh
    );

    // 2. Damaged-only HP Bars (InstancedMesh)
    const hpBgGeo = new THREE.BoxGeometry(0.76, 0.1, 0.03);
    const hpFillGeo = new THREE.BoxGeometry(0.72, 0.065, 0.04);
    this.disposables.push(hpBgGeo, hpFillGeo);

    this.hpBarMat = new THREE.MeshLambertMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(day.rockLight),
      emissiveIntensity: 0.22,
      flatShading: true,
    });
    this.disposableMats.push(this.hpBarMat);

    this.hpBgMesh = new THREE.InstancedMesh(hpBgGeo, this.hpBarMat, MAX_UNITS_VISUAL);
    this.hpFillMesh = new THREE.InstancedMesh(hpFillGeo, this.hpBarMat, MAX_UNITS_VISUAL);
    this.hpBgMesh.frustumCulled = false;
    this.hpFillMesh.frustumCulled = false;
    this.hpBgMesh.count = 0;
    this.hpFillMesh.count = 0;
    this.group.add(this.hpBgMesh, this.hpFillMesh);

    // 3. Temporary 8 Perimeter Archer Towers
    const postGeo = new THREE.BoxGeometry(0.32, 1.35, 0.32);
    const deckGeo = new THREE.BoxGeometry(1.55, 0.22, 1.55);
    const roofGeo = new THREE.ConeGeometry(1.22, 0.85, 4);
    this.disposables.push(postGeo, deckGeo, roofGeo);

    this.towerActiveRoofMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(team === 'blue' ? day.teamBlue : day.teamRed),
      flatShading: true,
    });
    this.towerDisabledMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(day.slotPadDisabled),
      flatShading: true,
    });
    this.disposableMats.push(this.towerActiveRoofMat, this.towerDisabledMat);

    for (let i = 0; i < 8; i++) {
      const [tx, tz] = PERIMETER_TOWER_COORDS[i];
      const baseH = PERIMETER_TOWER_HEIGHTS[i] ?? 2.22;
      const g = new THREE.Group();
      g.position.set(tx, baseH, tz);
      g.visible = false;

      const postOffsets: [number, number][] = [
        [-0.5, -0.5],
        [0.5, -0.5],
        [-0.5, 0.5],
        [0.5, 0.5],
      ];
      for (const [px, pz] of postOffsets) {
        const post = new THREE.Mesh(postGeo, this.mats.wood);
        post.position.set(px, 0.68, pz);
        post.castShadow = true;
        post.receiveShadow = true;
        g.add(post);
      }

      const deck = new THREE.Mesh(deckGeo, this.mats.buildingWall);
      deck.position.set(0, 1.4, 0);
      deck.castShadow = true;
      deck.receiveShadow = true;
      g.add(deck);

      const roof = new THREE.Mesh(roofGeo, this.towerActiveRoofMat);
      roof.position.set(0, 1.92, 0);
      roof.rotation.y = Math.PI / 4;
      roof.castShadow = true;
      g.add(roof);

      this.towerGroups.push(g);
      this.towerRoofMeshes.push(roof);
      this.group.add(g);
    }

    // 4. Thin Line Projectiles
    this.shotLinePositions = new Float32Array(MAX_SHOT_LINES * 6);
    this.shotLineGeo = new THREE.BufferGeometry();
    this.shotLineGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.shotLinePositions, 3)
    );
    this.shotLineGeo.setDrawRange(0, 0);
    this.disposables.push(this.shotLineGeo);

    const shotMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.medium.color),
      transparent: true,
      opacity: 0.92,
    });
    this.disposableMats.push(shotMat);
    this.shotLineMesh = new THREE.LineSegments(this.shotLineGeo, shotMat);
    this.shotLineMesh.frustumCulled = false;
    this.group.add(this.shotLineMesh);

    // 5. Gold Coin Burst Points (no texture)
    this.coinPositions = new Float32Array(MAX_COIN_PARTICLES * 3);
    this.coinGeo = new THREE.BufferGeometry();
    this.coinGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.coinPositions, 3)
    );
    this.coinGeo.setDrawRange(0, 0);
    this.disposables.push(this.coinGeo);

    const coinMat = new THREE.PointsMaterial({
      color: new THREE.Color(GAME_CONFIG.aoe.rings.medium.color),
      size: 0.42,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.disposableMats.push(coinMat);
    this.coinPoints = new THREE.Points(this.coinGeo, coinMat);
    this.coinPoints.frustumCulled = false;
    this.group.add(this.coinPoints);

    for (let i = 0; i < MAX_COIN_PARTICLES; i++) {
      this.coinPool.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        duration: 0.75,
      });
    }

    // 6. Wall Hit Dust Points (no texture)
    this.dustPositions = new Float32Array(MAX_DUST_PARTICLES * 3);
    this.dustGeo = new THREE.BufferGeometry();
    this.dustGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.dustPositions, 3)
    );
    this.dustGeo.setDrawRange(0, 0);
    this.disposables.push(this.dustGeo);

    const dustMat = new THREE.PointsMaterial({
      color: new THREE.Color(day.rockWarm),
      size: 0.48,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this.disposableMats.push(dustMat);
    this.dustPoints = new THREE.Points(this.dustGeo, dustMat);
    this.dustPoints.frustumCulled = false;
    this.group.add(this.dustPoints);

    for (let i = 0; i < MAX_DUST_PARTICLES; i++) {
      this.dustPool.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        age: 0,
        duration: 0.5,
      });
    }
  }

  private nextRand(): number {
    this.particleRngSeed = (this.particleRngSeed * 1664525 + 1013904223) >>> 0;
    return this.particleRngSeed / 4294967296;
  }

  private spawnCoin(x: number, z: number): void {
    for (let i = 0; i < this.coinPool.length; i++) {
      const p = this.coinPool[i];
      if (!p.active) {
        p.active = true;
        p.x = x + (this.nextRand() - 0.5) * 0.5;
        p.y = 0.75;
        p.z = z + (this.nextRand() - 0.5) * 0.5;
        p.vx = (this.nextRand() - 0.5) * 2.2;
        p.vy = 3.2 + this.nextRand() * 1.8;
        p.vz = (this.nextRand() - 0.5) * 2.2;
        p.age = 0;
        p.duration = 0.72 + this.nextRand() * 0.18;
        return;
      }
    }
  }

  private spawnWallDust(dir: Direction): void {
    const { dx, dz, rx, rz } = getWallDirVec(dir);
    const wallD = DERIVED_MAP.wallDistance;
    const spread = DERIVED_MAP.wallWidth * 0.36;
    for (let k = 0; k < 8; k++) {
      for (let i = 0; i < this.dustPool.length; i++) {
        const p = this.dustPool[i];
        if (!p.active) {
          const lateral = (this.nextRand() - 0.5) * 2 * spread;
          p.active = true;
          p.x = dx * (wallD + 0.4) + rx * lateral;
          p.y = 0.4 + this.nextRand() * 1.1;
          p.z = dz * (wallD + 0.4) + rz * lateral;
          p.vx = dx * (0.8 + this.nextRand() * 1.2) + (this.nextRand() - 0.5) * 1.2;
          p.vy = 1.1 + this.nextRand() * 1.4;
          p.vz = dz * (0.8 + this.nextRand() * 1.2) + (this.nextRand() - 0.5) * 1.2;
          p.age = 0;
          p.duration = 0.42 + this.nextRand() * 0.18;
          break;
        }
      }
    }
  }

  public update(
    player: PlayerState,
    camera: THREE.Camera,
    islandWorldPos: THREE.Vector3,
    islandYaw: number,
    animDt: number,
    elapsedSec: number
  ): void {
    const simElapsed = player.combatStats.combatElapsedSec;

    // Reset death/shot trackers cleanly between combats
    if (simElapsed <= 0.05 && this.seenDeathIds.size > 0) {
      this.seenDeathIds.clear();
      this.seenShotIds.clear();
      for (const dir of DIRECTIONS) {
        delete this.lastWallHitSeen[dir];
      }
    }

    // 1. Update 8 perimeter archer towers (auto-install debug or built towerSlots)
    for (let i = 0; i < 8; i++) {
      const g = this.towerGroups[i];
      g.visible =
        player.autoInstallArcherTowers || player.towerSlots[i]?.towerType === 'archer';
      if (g.visible) {
        const disabled = isTowerSlotDisabled(player, i);
        this.towerRoofMeshes[i].material = disabled
          ? this.towerDisabledMat
          : this.towerActiveRoofMat;
      }
    }

    // 2. Render alive + shrinking dying soldiers (InstancedMesh)
    const aliveUnits = player.units.filter((u) => u.spawned && u.hp > 0);
    const dyingUnits = player.recentDeaths.filter(
      (d) => simElapsed - d.timeSec >= 0 && simElapsed - d.timeSec <= 0.3
    );

    let instIdx = 0;
    let hpIdx = 0;

    // Compute camera top-left target in island-local space for flying coins
    _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    _camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    camera.getWorldDirection(_camForward);
    _targetWorld
      .copy(camera.position)
      .addScaledVector(_camForward, 26)
      .addScaledVector(_camRight, -11.5)
      .addScaledVector(_camUp, 7.2);
    // Convert world target into island local space
    _targetWorld.sub(islandWorldPos);
    const cosNeg = Math.cos(-islandYaw);
    const sinNeg = Math.sin(-islandYaw);
    const localCoinTargetX = _targetWorld.x * cosNeg + _targetWorld.z * sinNeg;
    const localCoinTargetZ = -_targetWorld.x * sinNeg + _targetWorld.z * cosNeg;
    const localCoinTargetY = _targetWorld.y;

    for (let i = 0; i < aliveUnits.length && instIdx < MAX_UNITS_VISUAL; i++) {
      const u = aliveUnits[i];
      const isMoving =
        u.state === 'APPROACHING' ||
        u.state === 'BREACHING_TO_KEEP' ||
        u.state === 'SUPPORT_TRANSIT' ||
        u.state === 'ENGAGING_UNIT';

      const bob = isMoving
        ? Math.abs(Math.sin(elapsedSec * 10.5 + u.id * 0.7)) * 0.085
        : 0;

      const attackAge =
        u.lastAttackTimeSec !== undefined ? simElapsed - u.lastAttackTimeSec : 99;
      const attackThrust =
        attackAge >= 0 && attackAge <= 0.22
          ? Math.sin((attackAge / 0.22) * Math.PI) * 0.24
          : 0;

      const hitAge = u.lastHitTimeSec !== undefined ? simElapsed - u.lastHitTimeSec : 99;
      const isHitFlashing = hitAge >= 0 && hitAge <= 0.1;

      _dummy.position.set(u.x, bob, u.z);
      _dummy.rotation.set(attackThrust * 0.35, u.yaw, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();

      this.bodyMesh.setMatrixAt(instIdx, _dummy.matrix);
      this.headMesh.setMatrixAt(instIdx, _dummy.matrix);
      this.shieldMesh.setMatrixAt(instIdx, _dummy.matrix);

      // Weapon thrust forward along facing yaw
      const fwdX = Math.sin(u.yaw) * attackThrust;
      const fwdZ = Math.cos(u.yaw) * attackThrust;
      _weaponDummy.position.set(u.x + fwdX, bob, u.z + fwdZ);
      _weaponDummy.rotation.set(attackThrust * 0.55, u.yaw, 0);
      _weaponDummy.scale.set(1, 1, 1);
      _weaponDummy.updateMatrix();

      this.hiltMesh.setMatrixAt(instIdx, _weaponDummy.matrix);
      this.bladeMesh.setMatrixAt(instIdx, _weaponDummy.matrix);

      const isEnemy = u.team === 'enemy';
      if (isHitFlashing) {
        this.bodyMesh.setColorAt(instIdx, _whiteColor);
        this.headMesh.setColorAt(instIdx, _whiteColor);
        this.shieldMesh.setColorAt(instIdx, _whiteColor);
        this.hiltMesh.setColorAt(instIdx, _whiteColor);
        this.bladeMesh.setColorAt(instIdx, _whiteColor);
      } else {
        this.bodyMesh.setColorAt(
          instIdx,
          isEnemy ? this.enemyBodyColor : this.allyBodyColor
        );
        this.headMesh.setColorAt(
          instIdx,
          isEnemy ? this.enemyHeadColor : this.allyHeadColor
        );
        this.shieldMesh.setColorAt(
          instIdx,
          isEnemy ? this.shieldEnemyColor : this.shieldAllyColor
        );
        this.hiltMesh.setColorAt(instIdx, this.hiltWoodColor);
        this.bladeMesh.setColorAt(instIdx, this.weaponSteelColor);
      }
      instIdx++;

      // Damaged-only HP bar above unit head
      if (u.hp < u.maxHp && hpIdx < MAX_UNITS_VISUAL) {
        const hpRatio = Math.max(0.02, Math.min(1, u.hp / u.maxHp));
        _hpDummy.position.set(u.x, bob + 1.06, u.z);
        _hpDummy.quaternion.copy(camera.quaternion);
        // Cancel island rotation on billboard quaternion
        _hpDummy.rotateY(-islandYaw);
        _hpDummy.scale.set(1, 1, 1);
        _hpDummy.updateMatrix();
        this.hpBgMesh.setMatrixAt(hpIdx, _hpDummy.matrix);
        this.hpBgMesh.setColorAt(hpIdx, this.hpBgColor);

        _hpDummy.scale.set(hpRatio, 1, 1);
        _hpDummy.translateX(-(1 - hpRatio) * 0.36);
        _hpDummy.updateMatrix();
        this.hpFillMesh.setMatrixAt(hpIdx, _hpDummy.matrix);
        this.hpFillMesh.setColorAt(
          hpIdx,
          isEnemy ? this.hpEnemyColor : this.hpAllyColor
        );
        hpIdx++;
      }
    }

    // Dying 0.3s shrink visuals + trigger gold coins on newly dead enemies
    for (let i = 0; i < player.recentDeaths.length; i++) {
      const d = player.recentDeaths[i];
      if (!this.seenDeathIds.has(d.id)) {
        this.seenDeathIds.add(d.id);
        if (d.team === 'enemy') {
          for (let c = 0; c < 3; c++) {
            this.spawnCoin(d.x, d.z);
          }
        }
      }
    }

    for (let i = 0; i < dyingUnits.length && instIdx < MAX_UNITS_VISUAL; i++) {
      const d = dyingUnits[i];
      const age = Math.max(0, simElapsed - d.timeSec);
      const shrink = Math.max(0.05, 1 - age / 0.3);
      const isEnemy = d.team === 'enemy';

      _dummy.position.set(d.x, -age * 0.35, d.z);
      _dummy.rotation.set(age * 1.4, d.yaw, 0);
      _dummy.scale.set(shrink, shrink, shrink);
      _dummy.updateMatrix();

      this.bodyMesh.setMatrixAt(instIdx, _dummy.matrix);
      this.headMesh.setMatrixAt(instIdx, _dummy.matrix);
      this.shieldMesh.setMatrixAt(instIdx, _dummy.matrix);
      this.hiltMesh.setMatrixAt(instIdx, _dummy.matrix);
      this.bladeMesh.setMatrixAt(instIdx, _dummy.matrix);

      this.bodyMesh.setColorAt(
        instIdx,
        isEnemy ? this.enemyBodyColor : this.allyBodyColor
      );
      this.headMesh.setColorAt(
        instIdx,
        isEnemy ? this.enemyHeadColor : this.allyHeadColor
      );
      this.shieldMesh.setColorAt(
        instIdx,
        isEnemy ? this.shieldEnemyColor : this.shieldAllyColor
      );
      this.hiltMesh.setColorAt(instIdx, this.hiltWoodColor);
      this.bladeMesh.setColorAt(instIdx, this.weaponSteelColor);
      instIdx++;
    }

    this.bodyMesh.count = instIdx;
    this.headMesh.count = instIdx;
    this.shieldMesh.count = instIdx;
    this.hiltMesh.count = instIdx;
    this.bladeMesh.count = instIdx;
    this.hpBgMesh.count = hpIdx;
    this.hpFillMesh.count = hpIdx;

    if (instIdx > 0) {
      this.bodyMesh.instanceMatrix.needsUpdate = true;
      this.headMesh.instanceMatrix.needsUpdate = true;
      this.shieldMesh.instanceMatrix.needsUpdate = true;
      this.hiltMesh.instanceMatrix.needsUpdate = true;
      this.bladeMesh.instanceMatrix.needsUpdate = true;
      if (this.bodyMesh.instanceColor) this.bodyMesh.instanceColor.needsUpdate = true;
      if (this.headMesh.instanceColor) this.headMesh.instanceColor.needsUpdate = true;
      if (this.shieldMesh.instanceColor) this.shieldMesh.instanceColor.needsUpdate = true;
      if (this.hiltMesh.instanceColor) this.hiltMesh.instanceColor.needsUpdate = true;
      if (this.bladeMesh.instanceColor) this.bladeMesh.instanceColor.needsUpdate = true;
    }
    if (hpIdx > 0) {
      this.hpBgMesh.instanceMatrix.needsUpdate = true;
      this.hpFillMesh.instanceMatrix.needsUpdate = true;
      if (this.hpBgMesh.instanceColor) this.hpBgMesh.instanceColor.needsUpdate = true;
      if (this.hpFillMesh.instanceColor) this.hpFillMesh.instanceColor.needsUpdate = true;
    }

    // 3. Thin Line Projectiles from Central & Perimeter Towers
    for (let i = 0; i < player.towerShotEvents.length; i++) {
      const evt = player.towerShotEvents[i];
      if (!this.seenShotIds.has(evt.id)) {
        this.seenShotIds.add(evt.id);
        this.shotTraces.push({
          id: evt.id,
          fromX: evt.fromX,
          fromY: evt.fromY,
          fromZ: evt.fromZ,
          toX: evt.toX,
          toY: evt.toY,
          toZ: evt.toZ,
          age: 0,
          duration: 0.14,
        });
      }
    }

    let lineVerts = 0;
    for (let i = this.shotTraces.length - 1; i >= 0; i--) {
      const tr = this.shotTraces[i];
      tr.age += animDt;
      if (tr.age >= tr.duration) {
        this.shotTraces.splice(i, 1);
        continue;
      }
      if (lineVerts / 2 < MAX_SHOT_LINES) {
        const base = lineVerts * 3;
        this.shotLinePositions[base] = tr.fromX;
        this.shotLinePositions[base + 1] = tr.fromY;
        this.shotLinePositions[base + 2] = tr.fromZ;
        this.shotLinePositions[base + 3] = tr.toX;
        this.shotLinePositions[base + 4] = tr.toY;
        this.shotLinePositions[base + 5] = tr.toZ;
        lineVerts += 2;
      }
    }
    this.shotLineGeo.setDrawRange(0, lineVerts);
    if (lineVerts > 0) {
      this.shotLineGeo.attributes.position.needsUpdate = true;
    }

    // 4. Gold Coin Particles flying toward HUD coin area
    let coinCount = 0;
    for (let i = 0; i < this.coinPool.length; i++) {
      const p = this.coinPool[i];
      if (!p.active) continue;
      p.age += animDt;
      if (p.age >= p.duration) {
        p.active = false;
        continue;
      }
      const progress = p.age / p.duration;
      if (progress < 0.32) {
        p.x += p.vx * animDt;
        p.y += p.vy * animDt;
        p.z += p.vz * animDt;
        p.vy -= 7.5 * animDt;
      } else {
        const pull = Math.min(1, animDt * 6.5);
        p.x = THREE.MathUtils.lerp(p.x, localCoinTargetX, pull);
        p.y = THREE.MathUtils.lerp(p.y, localCoinTargetY, pull);
        p.z = THREE.MathUtils.lerp(p.z, localCoinTargetZ, pull);
      }
      const base = coinCount * 3;
      this.coinPositions[base] = p.x;
      this.coinPositions[base + 1] = p.y;
      this.coinPositions[base + 2] = p.z;
      coinCount++;
    }
    this.coinGeo.setDrawRange(0, coinCount);
    if (coinCount > 0) {
      this.coinGeo.attributes.position.needsUpdate = true;
    }

    // 5. Wall Hit Dust Particles
    for (const dir of DIRECTIONS) {
      const hitAt = player.wallLastHitAt[dir];
      if (hitAt !== undefined && hitAt !== this.lastWallHitSeen[dir]) {
        this.lastWallHitSeen[dir] = hitAt;
        this.spawnWallDust(dir);
      }
    }

    let dustCount = 0;
    for (let i = 0; i < this.dustPool.length; i++) {
      const p = this.dustPool[i];
      if (!p.active) continue;
      p.age += animDt;
      if (p.age >= p.duration) {
        p.active = false;
        continue;
      }
      p.x += p.vx * animDt;
      p.y += p.vy * animDt;
      p.z += p.vz * animDt;
      p.vx *= 0.96;
      p.vz *= 0.96;
      const base = dustCount * 3;
      this.dustPositions[base] = p.x;
      this.dustPositions[base + 1] = p.y;
      this.dustPositions[base + 2] = p.z;
      dustCount++;
    }
    this.dustGeo.setDrawRange(0, dustCount);
    if (dustCount > 0) {
      this.dustGeo.attributes.position.needsUpdate = true;
    }

    // Suppress unused _color lint if not needed directly
    void _color;
  }

  public dispose(): void {
    for (const g of this.disposables) g.dispose();
    for (const m of this.disposableMats) m.dispose();
  }
}
