import * as THREE from 'three';
import { GAME_CONFIG } from '../sim/configLoader';

const DAY = GAME_CONFIG.art.day;
const NIGHT = GAME_CONFIG.art.night;

interface AnimatedColorPair {
  material: THREE.MeshLambertMaterial;
  day: THREE.Color;
  night: THREE.Color;
}

export interface PaletteMaterials {
  ground: THREE.MeshLambertMaterial;
  groundPatchA: THREE.MeshLambertMaterial;
  groundPatchB: THREE.MeshLambertMaterial;
  road: THREE.MeshLambertMaterial;
  cliffLayer1: THREE.MeshLambertMaterial;
  cliffLayer2: THREE.MeshLambertMaterial;
  cliffLayer3: THREE.MeshLambertMaterial;
  rockLight: THREE.MeshLambertMaterial;
  rockWarm: THREE.MeshLambertMaterial;
  treeLight: THREE.MeshLambertMaterial;
  treeDark: THREE.MeshLambertMaterial;
  buildingWall: THREE.MeshLambertMaterial;
  courtyardFloor: THREE.MeshLambertMaterial;
  wood: THREE.MeshLambertMaterial;
  teamBlue: THREE.MeshLambertMaterial;
  teamBlueAccent: THREE.MeshLambertMaterial;
  teamRed: THREE.MeshLambertMaterial;
  teamRedAccent: THREE.MeshLambertMaterial;
  windowGlow: THREE.MeshLambertMaterial;
  torchFlame: THREE.MeshLambertMaterial;
  gateGlowDisc: THREE.MeshLambertMaterial;
  slotPadIdle: THREE.MeshLambertMaterial;
  slotPadHover: THREE.MeshLambertMaterial;
  slotPadSelected: THREE.MeshLambertMaterial;
  slotPadDisabled: THREE.MeshLambertMaterial;
  courtyardPadIdle: THREE.MeshLambertMaterial;
  npcBeacon: THREE.MeshLambertMaterial;
  testMarker: THREE.MeshLambertMaterial;
  padInstanced: THREE.MeshLambertMaterial;
  selectionRing: THREE.MeshLambertMaterial;
  updateDayNight: (nightBlend: number) => void;
  dispose: () => void;
}

function flatLambert(
  hex: string,
  extra?: Partial<THREE.MeshLambertMaterialParameters>
): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({
    color: new THREE.Color(hex),
    flatShading: true,
    ...extra,
  });
}

export function createPaletteMaterials(): PaletteMaterials {
  const ground = flatLambert(DAY.ground);
  const groundPatchA = flatLambert(DAY.groundPatchA, {
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const groundPatchB = flatLambert(DAY.groundPatchB, {
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const road = flatLambert(DAY.road, {
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const cliffLayer1 = flatLambert(DAY.cliffLayer1);
  const cliffLayer2 = flatLambert(DAY.cliffLayer2);
  const cliffLayer3 = flatLambert(DAY.cliffLayer3);
  const rockLight = flatLambert(DAY.rockLight);
  const rockWarm = flatLambert(DAY.rockWarm);
  const treeLight = flatLambert(DAY.treeLight);
  const treeDark = flatLambert(DAY.treeDark);
  const buildingWall = flatLambert(DAY.buildingWall);
  const courtyardFloor = flatLambert(DAY.courtyardFloor);
  const wood = flatLambert(DAY.wood);
  const teamBlue = flatLambert(DAY.teamBlue);
  const teamBlueAccent = flatLambert(DAY.teamBlueAccent);
  const teamRed = flatLambert(DAY.teamRed);
  const teamRedAccent = flatLambert(DAY.teamRedAccent);
  const windowGlow = flatLambert(DAY.windowGlow, {
    emissive: new THREE.Color(DAY.windowGlowEmissive),
    emissiveIntensity: GAME_CONFIG.art.lighting.dayGlowIntensity,
  });
  const torchFlame = flatLambert(DAY.torchFlame, {
    emissive: new THREE.Color(DAY.torchEmissive),
    emissiveIntensity: GAME_CONFIG.art.lighting.dayGlowIntensity,
  });
  const gateGlowDisc = flatLambert(DAY.gateGlow, {
    emissive: new THREE.Color(DAY.gateGlow),
    emissiveIntensity: 1.0,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
  const slotPadIdle = flatLambert(DAY.slotPadIdle);
  const slotPadHover = flatLambert(DAY.slotPadHover);
  const slotPadSelected = flatLambert(DAY.slotPadSelected);
  const slotPadDisabled = flatLambert(DAY.slotPadDisabled);
  const courtyardPadIdle = flatLambert(DAY.courtyardPadIdle);
  const npcBeacon = flatLambert(DAY.npcBeacon, {
    emissive: new THREE.Color(DAY.npcBeacon),
    emissiveIntensity: 0.25,
  });
  const testMarker = flatLambert(DAY.slotPadHover, {
    emissive: new THREE.Color(DAY.slotPadHover),
    emissiveIntensity: 0.25,
  });
  const padInstanced = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    flatShading: true,
  });
  const selectionRing = flatLambert(DAY.slotPadSelected, {
    emissive: new THREE.Color(DAY.slotPadSelected),
    emissiveIntensity: 0.45,
    side: THREE.DoubleSide,
  });

  const pairs: AnimatedColorPair[] = [
    { material: ground, day: new THREE.Color(DAY.ground), night: new THREE.Color(NIGHT.ground) },
    { material: groundPatchA, day: new THREE.Color(DAY.groundPatchA), night: new THREE.Color(NIGHT.groundPatchA) },
    { material: groundPatchB, day: new THREE.Color(DAY.groundPatchB), night: new THREE.Color(NIGHT.groundPatchB) },
    { material: road, day: new THREE.Color(DAY.road), night: new THREE.Color(NIGHT.road) },
    { material: cliffLayer1, day: new THREE.Color(DAY.cliffLayer1), night: new THREE.Color(NIGHT.cliffLayer1) },
    { material: cliffLayer2, day: new THREE.Color(DAY.cliffLayer2), night: new THREE.Color(NIGHT.cliffLayer2) },
    { material: cliffLayer3, day: new THREE.Color(DAY.cliffLayer3), night: new THREE.Color(NIGHT.cliffLayer3) },
    { material: rockLight, day: new THREE.Color(DAY.rockLight), night: new THREE.Color(NIGHT.rockLight) },
    { material: rockWarm, day: new THREE.Color(DAY.rockWarm), night: new THREE.Color(NIGHT.rockWarm) },
    { material: treeLight, day: new THREE.Color(DAY.treeLight), night: new THREE.Color(NIGHT.treeLight) },
    { material: treeDark, day: new THREE.Color(DAY.treeDark), night: new THREE.Color(NIGHT.treeDark) },
    { material: buildingWall, day: new THREE.Color(DAY.buildingWall), night: new THREE.Color(NIGHT.buildingWall) },
    { material: courtyardFloor, day: new THREE.Color(DAY.courtyardFloor), night: new THREE.Color(NIGHT.courtyardFloor) },
    { material: wood, day: new THREE.Color(DAY.wood), night: new THREE.Color(NIGHT.wood) },
    { material: teamBlue, day: new THREE.Color(DAY.teamBlue), night: new THREE.Color(NIGHT.teamBlue) },
    { material: teamBlueAccent, day: new THREE.Color(DAY.teamBlueAccent), night: new THREE.Color(NIGHT.teamBlueAccent) },
    { material: teamRed, day: new THREE.Color(DAY.teamRed), night: new THREE.Color(NIGHT.teamRed) },
    { material: teamRedAccent, day: new THREE.Color(DAY.teamRedAccent), night: new THREE.Color(NIGHT.teamRedAccent) },
    { material: windowGlow, day: new THREE.Color(DAY.windowGlow), night: new THREE.Color(NIGHT.windowGlow) },
    { material: torchFlame, day: new THREE.Color(DAY.torchFlame), night: new THREE.Color(NIGHT.torchFlame) },
    { material: slotPadIdle, day: new THREE.Color(DAY.slotPadIdle), night: new THREE.Color(NIGHT.slotPadIdle) },
    { material: slotPadHover, day: new THREE.Color(DAY.slotPadHover), night: new THREE.Color(NIGHT.slotPadHover) },
    { material: slotPadSelected, day: new THREE.Color(DAY.slotPadSelected), night: new THREE.Color(NIGHT.slotPadSelected) },
    { material: slotPadDisabled, day: new THREE.Color(DAY.slotPadDisabled), night: new THREE.Color(NIGHT.slotPadDisabled) },
    { material: courtyardPadIdle, day: new THREE.Color(DAY.courtyardPadIdle), night: new THREE.Color(NIGHT.courtyardPadIdle) },
    { material: npcBeacon, day: new THREE.Color(DAY.npcBeacon), night: new THREE.Color(NIGHT.npcBeacon) },
  ];

  const glowDayEmissive = new THREE.Color(DAY.windowGlowEmissive);
  const glowNightEmissive = new THREE.Color(NIGHT.windowGlowEmissive);
  const torchDayEmissive = new THREE.Color(DAY.torchEmissive);
  const torchNightEmissive = new THREE.Color(NIGHT.torchEmissive);

  const allMaterials = [
    ground,
    groundPatchA,
    groundPatchB,
    road,
    cliffLayer1,
    cliffLayer2,
    cliffLayer3,
    rockLight,
    rockWarm,
    treeLight,
    treeDark,
    buildingWall,
    courtyardFloor,
    wood,
    teamBlue,
    teamBlueAccent,
    teamRed,
    teamRedAccent,
    windowGlow,
    torchFlame,
    gateGlowDisc,
    slotPadIdle,
    slotPadHover,
    slotPadSelected,
    slotPadDisabled,
    courtyardPadIdle,
    npcBeacon,
    testMarker,
    padInstanced,
    selectionRing,
  ];

  return {
    ground,
    groundPatchA,
    groundPatchB,
    road,
    cliffLayer1,
    cliffLayer2,
    cliffLayer3,
    rockLight,
    rockWarm,
    treeLight,
    treeDark,
    buildingWall,
    courtyardFloor,
    wood,
    teamBlue,
    teamBlueAccent,
    teamRed,
    teamRedAccent,
    windowGlow,
    torchFlame,
    gateGlowDisc,
    slotPadIdle,
    slotPadHover,
    slotPadSelected,
    slotPadDisabled,
    courtyardPadIdle,
    npcBeacon,
    testMarker,
    padInstanced,
    selectionRing,
    updateDayNight: (nightBlend: number) => {
      for (const pair of pairs) {
        pair.material.color.copy(pair.day).lerp(pair.night, nightBlend);
      }
      const glowInt = THREE.MathUtils.lerp(
        GAME_CONFIG.art.lighting.dayGlowIntensity,
        GAME_CONFIG.art.lighting.nightGlowIntensity,
        nightBlend
      );
      windowGlow.emissive.copy(glowDayEmissive).lerp(glowNightEmissive, nightBlend);
      windowGlow.emissiveIntensity = glowInt;

      torchFlame.emissive.copy(torchDayEmissive).lerp(torchNightEmissive, nightBlend);
      torchFlame.emissiveIntensity = glowInt;

      gateGlowDisc.opacity = nightBlend * GAME_CONFIG.art.lighting.nightGateGlowOpacity;
      gateGlowDisc.visible = gateGlowDisc.opacity > 0.01;
    },
    dispose: () => {
      for (const m of allMaterials) {
        m.dispose();
      }
    },
  };
}
