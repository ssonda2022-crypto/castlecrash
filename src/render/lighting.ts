import * as THREE from 'three';
import { GAME_CONFIG } from '../sim/configLoader';
import { DERIVED_MAP } from '../sim/mapDerived';
import { TimeOfDay } from '../sim/types';

export type ShadowQuality = 'low' | 'medium' | 'high';

export interface LightingRig {
  hemi: THREE.HemisphereLight;
  ambient: THREE.AmbientLight;
  dirLight: THREE.DirectionalLight;
  fog: THREE.FogExp2;
  skyBackdrop: THREE.Mesh;
  update: (
    timeOfDay: TimeOfDay,
    dt: number,
    focusCenter: THREE.Vector3,
    isOverview: boolean
  ) => number;
  setShadowQuality: (quality: ShadowQuality, isSoftwareGl: boolean) => void;
  dispose: () => void;
}

const DAY = GAME_CONFIG.art.day;
const NIGHT = GAME_CONFIG.art.night;
const LIGHT_CFG = GAME_CONFIG.art.lighting;

const DAY_DIR_COLOR = new THREE.Color(DAY.dirLight);
const NIGHT_DIR_COLOR = new THREE.Color(NIGHT.dirLight);

const DAY_HEMI_SKY = new THREE.Color(DAY.hemiSky);
const DAY_HEMI_GROUND = new THREE.Color(DAY.hemiGround);
const NIGHT_HEMI_SKY = new THREE.Color(NIGHT.hemiSky);
const NIGHT_HEMI_GROUND = new THREE.Color(NIGHT.hemiGround);

const DAY_AMBIENT_COLOR = new THREE.Color(DAY.ambientNavy);
const NIGHT_AMBIENT_COLOR = new THREE.Color(NIGHT.ambientNavy);

const DAY_FOG_COLOR = new THREE.Color(DAY.fog);
const NIGHT_FOG_COLOR = new THREE.Color(NIGHT.fog);

const DAY_SKY_TOP = new THREE.Color(DAY.skyTop);
const DAY_SKY_BOTTOM = new THREE.Color(DAY.skyBottom);
const NIGHT_SKY_TOP = new THREE.Color(NIGHT.skyTop);
const NIGHT_SKY_BOTTOM = new THREE.Color(NIGHT.skyBottom);

function computeLightOffset(elevDeg: number, azimDeg: number): THREE.Vector3 {
  const elev = THREE.MathUtils.degToRad(elevDeg);
  const azim = THREE.MathUtils.degToRad(azimDeg);
  const dist = 115;
  const horiz = Math.cos(elev) * dist;
  return new THREE.Vector3(
    Math.cos(azim) * horiz,
    Math.sin(elev) * dist,
    Math.sin(azim) * horiz
  );
}

export function createLightingRig(
  scene: THREE.Scene,
  isSoftwareGl: boolean,
  initialShadowSize: number
): LightingRig {
  const fog = new THREE.FogExp2(DAY_FOG_COLOR.getHex(), LIGHT_CFG.dayFogDensity);
  scene.fog = fog;

  const skyGeo = new THREE.PlaneGeometry(2, 2);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: DAY_SKY_TOP.clone() },
      uBottom: { value: DAY_SKY_BOTTOM.clone() },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.99999, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uTop;
      uniform vec3 uBottom;
      varying vec2 vUv;
      void main() {
        vec3 col = mix(uBottom, uTop, vUv.y);
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
    depthTest: false,
    depthWrite: false,
  });
  const skyBackdrop = new THREE.Mesh(skyGeo, skyMat);
  skyBackdrop.frustumCulled = false;
  skyBackdrop.renderOrder = -1000;
  scene.add(skyBackdrop);

  const hemi = new THREE.HemisphereLight(
    DAY_HEMI_SKY,
    DAY_HEMI_GROUND,
    LIGHT_CFG.dayHemiIntensity
  );
  scene.add(hemi);

  const ambient = new THREE.AmbientLight(
    DAY_AMBIENT_COLOR,
    LIGHT_CFG.dayAmbientIntensity
  );
  scene.add(ambient);

  const initOffset = computeLightOffset(
    LIGHT_CFG.daySunElevationDeg,
    LIGHT_CFG.sunAzimuthDeg
  );
  const dirLight = new THREE.DirectionalLight(
    DAY_DIR_COLOR,
    LIGHT_CFG.dayDirIntensity
  );
  dirLight.position.copy(initOffset);
  dirLight.castShadow = !isSoftwareGl;
  dirLight.shadow.bias = -0.0003;
  dirLight.shadow.normalBias = 0.025;
  const initBound = Math.ceil(DERIVED_MAP.islandRadius + 5);
  dirLight.shadow.camera.left = -initBound;
  dirLight.shadow.camera.right = initBound;
  dirLight.shadow.camera.top = initBound;
  dirLight.shadow.camera.bottom = -initBound;
  dirLight.shadow.camera.near = 2;
  dirLight.shadow.camera.far = 260;
  const mapDim = isSoftwareGl ? 512 : initialShadowSize;
  dirLight.shadow.mapSize.set(mapDim, mapDim);
  scene.add(dirLight);
  scene.add(dirLight.target);

  let nightBlend = 0;
  let currentBound = initBound;
  const tmpOffset = new THREE.Vector3();
  const shadowCenter = new THREE.Vector3();

  return {
    hemi,
    ambient,
    dirLight,
    fog,
    skyBackdrop,
    update: (
      timeOfDay: TimeOfDay,
      dt: number,
      focusCenter: THREE.Vector3,
      isOverview: boolean
    ): number => {
      const targetBlend = timeOfDay === 'NIGHT' ? 1 : 0;
      nightBlend = THREE.MathUtils.damp(nightBlend, targetBlend, 3.0, dt);

      (skyMat.uniforms.uTop.value as THREE.Color)
        .copy(DAY_SKY_TOP)
        .lerp(NIGHT_SKY_TOP, nightBlend);
      (skyMat.uniforms.uBottom.value as THREE.Color)
        .copy(DAY_SKY_BOTTOM)
        .lerp(NIGHT_SKY_BOTTOM, nightBlend);

      fog.color.copy(DAY_FOG_COLOR).lerp(NIGHT_FOG_COLOR, nightBlend);
      fog.density = THREE.MathUtils.lerp(
        LIGHT_CFG.dayFogDensity,
        LIGHT_CFG.nightFogDensity,
        nightBlend
      );

      dirLight.color.copy(DAY_DIR_COLOR).lerp(NIGHT_DIR_COLOR, nightBlend);
      dirLight.intensity = THREE.MathUtils.lerp(
        LIGHT_CFG.dayDirIntensity,
        LIGHT_CFG.nightDirIntensity,
        nightBlend
      );

      const elevDeg = THREE.MathUtils.lerp(
        LIGHT_CFG.daySunElevationDeg,
        LIGHT_CFG.nightMoonElevationDeg,
        nightBlend
      );
      tmpOffset.copy(computeLightOffset(elevDeg, LIGHT_CFG.sunAzimuthDeg));

      if (isOverview) {
        shadowCenter.set(0, 0, 0);
      } else {
        shadowCenter.copy(focusCenter);
      }

      dirLight.target.position.copy(shadowCenter);
      dirLight.position.copy(shadowCenter).add(tmpOffset);

      const singleIslandBound = Math.ceil(DERIVED_MAP.islandRadius + 5);
      const goalBound = isOverview ? Math.ceil(DERIVED_MAP.centerOffsetFromOrigin + DERIVED_MAP.islandRadius + 6) : singleIslandBound;
      if (Math.abs(currentBound - goalBound) > 0.3) {
        currentBound = THREE.MathUtils.damp(currentBound, goalBound, 6, dt);
        dirLight.shadow.camera.left = -currentBound;
        dirLight.shadow.camera.right = currentBound;
        dirLight.shadow.camera.top = currentBound;
        dirLight.shadow.camera.bottom = -currentBound;
        dirLight.shadow.camera.updateProjectionMatrix();
      }

      hemi.color.copy(DAY_HEMI_SKY).lerp(NIGHT_HEMI_SKY, nightBlend);
      hemi.groundColor.copy(DAY_HEMI_GROUND).lerp(NIGHT_HEMI_GROUND, nightBlend);
      hemi.intensity = THREE.MathUtils.lerp(
        LIGHT_CFG.dayHemiIntensity,
        LIGHT_CFG.nightHemiIntensity,
        nightBlend
      );

      ambient.color.copy(DAY_AMBIENT_COLOR).lerp(NIGHT_AMBIENT_COLOR, nightBlend);
      ambient.intensity = THREE.MathUtils.lerp(
        LIGHT_CFG.dayAmbientIntensity,
        LIGHT_CFG.nightAmbientIntensity,
        nightBlend
      );

      return nightBlend;
    },
    setShadowQuality: (quality: ShadowQuality, softwareGl: boolean) => {
      if (softwareGl) {
        dirLight.castShadow = false;
        return;
      }
      dirLight.castShadow = true;
      const size = quality === 'high' ? 2048 : quality === 'medium' ? 1024 : 512;
      dirLight.shadow.mapSize.set(size, size);
      if (dirLight.shadow.map) {
        dirLight.shadow.map.dispose();
        dirLight.shadow.map = null;
      }
    },
    dispose: () => {
      skyGeo.dispose();
      skyMat.dispose();
    },
  };
}
