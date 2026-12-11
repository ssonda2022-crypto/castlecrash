import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AoeEvaluationResult,
  DensityTempoStats,
  DensityTestConfig,
} from './render/densityTest';
import {
  CameraViewMode,
  DioramaScene,
  OverlayProjection,
  RenderStats,
  ZoomStage,
} from './render/DioramaScene';
import { ShadowQuality } from './render/lighting';
import { GAME_CONFIG } from './sim/configLoader';
import { GameEngine } from './sim/GameEngine';
import {
  BarracksOrder,
  CourtyardBuildingType,
  DIRECTION_LABELS,
  DIRECTIONS,
  Direction,
  Phase,
  SimState,
  SlotSelection,
} from './sim/types';
import { BuildDock } from './ui/BuildDock';
import { DensityTestPanel } from './ui/DensityTestPanel';
import { CombatAlertToast, HudOverlay } from './ui/HudOverlay';

function cloneSimState(state: SimState): SimState {
  return structuredClone(state);
}

function createZeroDirCounts(): Record<Direction, { ally: number; enemy: number }> {
  return {
    N: { ally: 0, enemy: 0 },
    E: { ally: 0, enemy: 0 },
    S: { ally: 0, enemy: 0 },
    W: { ally: 0, enemy: 0 },
  };
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<GameEngine | null>(null);
  const dioramaRef = useRef<DioramaScene | null>(null);

  if (!engineRef.current) {
    engineRef.current = new GameEngine();
  }

  const [simState, setSimState] = useState<SimState>(() =>
    cloneSimState(engineRef.current!.getState())
  );
  const [selectedSlot, setSelectedSlot] = useState<SlotSelection | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('focus-blue');
  const [focusedDirection, setFocusedDirection] = useState<Direction | null>(null);
  const [zoomStage, setZoomStage] = useState<ZoomStage>('island');
  const [rotationStep, setRotationStep] = useState<number>(0);
  const [rotationLocked, setRotationLocked] = useState(false);
  const [manualCameraOverride, setManualCameraOverride] = useState(false);
  const manualCameraOverrideRef = useRef(false);
  const [autoFocusDangerDir, setAutoFocusDangerDir] = useState(true);
  const autoFocusDangerDirRef = useRef(true);
  const [trackCombatCentroid, setTrackCombatCentroid] = useState(true);
  const [simSpeed, setSimSpeed] = useState(1);
  const simSpeedRef = useRef(1);
  const [shadowQuality, setShadowQuality] = useState<ShadowQuality>(() =>
    typeof window !== 'undefined' && window.innerWidth >= 768 ? 'high' : 'medium'
  );
  const initialShadowQualityRef = useRef<ShadowQuality>(shadowQuality);
  const [desktopCollapsed, setDesktopCollapsed] = useState(false);
  const [hudHeight, setHudHeight] = useState(124);
  const [desktopDockTop, setDesktopDockTop] = useState(216);
  const [mobileSheetHeight, setMobileSheetHeight] = useState(0);
  const [projection, setProjection] = useState<OverlayProjection | null>(null);
  const [contextLost, setContextLost] = useState(false);
  const [courtyardPreviewShowcase, setCourtyardPreviewShowcase] = useState(false);

  const [densityPanelVisible, setDensityPanelVisible] = useState(true);
  const [densityConfig, setDensityConfig] = useState<DensityTestConfig>({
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
  });
  const densityEnabledRef = useRef(false);
  densityEnabledRef.current = densityConfig.enabled;
  const [tempoStats, setTempoStats] = useState<DensityTempoStats>({
    elapsedSec: 0,
    firstContactSec: null,
    eightyPctEngagedSec: null,
    engagedRatio: 0,
  });
  const [aoeEval, setAoeEval] = useState<AoeEvaluationResult>({
    narrowHits: 0,
    mediumHits: 0,
    wideHits: 0,
    bestPoint: { x: 0, z: 0 },
  });

  const [perfStats, setPerfStats] = useState<RenderStats>({
    fps: 60,
    triangles: 0,
    calls: 0,
  });
  const [blueDirCounts, setBlueDirCounts] = useState<
    Record<Direction, { ally: number; enemy: number }>
  >(createZeroDirCounts);
  const [redDirCounts, setRedDirCounts] = useState<
    Record<Direction, { ally: number; enemy: number }>
  >(createZeroDirCounts);

  const [alerts, setAlerts] = useState<CombatAlertToast[]>([]);
  const alertIdRef = useRef(1);
  const lastAlertByKeyRef = useRef<Record<string, number>>({});
  const prevBreachedRef = useRef<{
    blue: Record<Direction, boolean>;
    red: Record<Direction, boolean>;
  }>({
    blue: { N: false, E: false, S: false, W: false },
    red: { N: false, E: false, S: false, W: false },
  });

  const lastPhaseRef = useRef<Phase>(simState.phase);

  const pushCombatAlert = useCallback(
    (kind: 'WALL_BREACH' | 'HERO_DEATH', key: string, message: string) => {
      const now = performance.now();
      const last = lastAlertByKeyRef.current[key] ?? 0;
      if (now - last < 1800) return;
      lastAlertByKeyRef.current[key] = now;

      const id = alertIdRef.current++;
      setAlerts((prev) => [...prev.slice(-3), { id, kind, message }]);
      window.setTimeout(() => {
        setAlerts((prev) => prev.filter((item) => item.id !== id));
      }, 3200);
    },
    []
  );

  const setManualOverride = useCallback((val: boolean) => {
    manualCameraOverrideRef.current = val;
    setManualCameraOverride(val);
  }, []);

  const toggleIslandMode = useCallback(() => {
    setManualOverride(true);
    setFocusedDirection(null);
    setZoomStage('island');
    setCameraMode((prev) => {
      const next: CameraViewMode = prev === 'focus-blue' ? 'focus-red' : 'focus-blue';
      dioramaRef.current?.setCameraMode(next, true);
      return next;
    });
  }, [setManualOverride]);

  const handleCameraModeChange = useCallback((mode: CameraViewMode) => {
    setManualOverride(true);
    setFocusedDirection(null);
    setZoomStage('island');
    setCameraMode(mode);
    dioramaRef.current?.setCameraMode(mode, true);
  }, [setManualOverride]);

  const handleFocusDirectionToggle = useCallback(
    (dir: Direction) => {
      setManualOverride(true);
      if (focusedDirection === dir && zoomStage !== 'island') {
        setFocusedDirection(null);
        setZoomStage('island');
        dioramaRef.current?.setFocusedDirection(null);
      } else {
        setFocusedDirection(dir);
        setZoomStage('direction');
        dioramaRef.current?.setFocusedDirection(dir, 'direction');
      }
    },
    [focusedDirection, setManualOverride, zoomStage]
  );

  const handleZoomStageChange = useCallback(
    (stage: ZoomStage) => {
      setManualOverride(true);
      setZoomStage(stage);
      if (stage === 'island') {
        setFocusedDirection(null);
        dioramaRef.current?.setZoomStage('island');
      } else {
        const targetDir = focusedDirection ?? 'N';
        setFocusedDirection(targetDir);
        dioramaRef.current?.setZoomStage(stage, targetDir);
      }
    },
    [focusedDirection, setManualOverride]
  );

  const handleChangeSimSpeed = useCallback((speed: number) => {
    simSpeedRef.current = speed;
    setSimSpeed(speed);
    dioramaRef.current?.setSimSpeed(speed);
  }, []);

  const handleToggleAutoFocusDanger = useCallback(() => {
    setAutoFocusDangerDir((prev) => {
      const next = !prev;
      autoFocusDangerDirRef.current = next;
      if (next) {
        setManualOverride(false);
      }
      return next;
    });
  }, [setManualOverride]);

  const handleToggleTrackCombatCentroid = useCallback(() => {
    setTrackCombatCentroid((prev) => {
      const next = !prev;
      dioramaRef.current?.setTrackCombatCentroid(next);
      return next;
    });
  }, []);

  const syncFromEngine = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const raw = engine.getState();
    const snapshot = cloneSimState(raw);

    // Detect wall breaches across BOTH islands for edge alert notifications
    for (const team of ['blue', 'red'] as const) {
      for (const dir of DIRECTIONS) {
        const nowBreached = snapshot.players[team].walls[dir].breached;
        const wasBreached = prevBreachedRef.current[team][dir];
        if (nowBreached && !wasBreached) {
          const teamLabel = team === 'blue' ? '내 성' : '상대 성';
          pushCombatAlert(
            'WALL_BREACH',
            `breach-${team}-${dir}`,
            `${teamLabel} ${DIRECTION_LABELS[dir]} 성벽 붕괴!`
          );
        }
        prevBreachedRef.current[team][dir] = nowBreached;
      }
    }

    setSimState(snapshot);
    dioramaRef.current?.setSimState(snapshot);

    let liveBlueCounts = createZeroDirCounts();
    if (densityEnabledRef.current && dioramaRef.current) {
      liveBlueCounts = dioramaRef.current.getDensityCounts();
    } else {
      for (const u of snapshot.players.blue.units) {
        if (!u.spawned || u.hp <= 0) continue;
        if (u.team === 'enemy') liveBlueCounts[u.direction].enemy += 1;
        else liveBlueCounts[u.direction].ally += 1;
      }
    }
    setBlueDirCounts(liveBlueCounts);

    const redCounts = createZeroDirCounts();
    for (const u of snapshot.players.red.units) {
      if (!u.spawned || u.hp <= 0) continue;
      if (u.team === 'enemy') redCounts[u.direction].enemy += 1;
      else redCounts[u.direction].ally += 1;
    }
    setRedDirCounts(redCounts);

    if (dioramaRef.current) {
      setPerfStats(dioramaRef.current.getRenderStats());
      setTempoStats(dioramaRef.current.getDensityTempoStats());
      setAoeEval(dioramaRef.current.evaluateDensityAoeHits());
    }

    const computeHottestCombatDir = (): Direction => {
      const bluePlayer = snapshot.players.blue;
      let bestDir: Direction = snapshot.nextNpcWave.directions[0] ?? 'N';
      let bestScore = -1;
      for (const dir of DIRECTIONS) {
        const w = bluePlayer.walls[dir];
        const hpLoss = w.maxHp > 0 ? 1 - w.hp / w.maxHp : 1;
        const npcBonus = snapshot.nextNpcWave.directions.includes(dir) ? 2 : 0;
        let fighting = 0;
        for (const u of bluePlayer.units) {
          if (
            u.spawned &&
            u.hp > 0 &&
            u.direction === dir &&
            (u.state === 'ENGAGING_UNIT' ||
              u.state === 'ATTACKING_WALL' ||
              u.state === 'BREACHING_TO_KEEP' ||
              u.state === 'ATTACKING_KEEP')
          ) {
            fighting += 1;
          }
        }
        const score =
          fighting * 3 +
          liveBlueCounts[dir].enemy * 0.4 +
          (w.breached ? 3 : 0) +
          hpLoss +
          npcBonus;
        if (score > bestScore) {
          bestScore = score;
          bestDir = dir;
        }
      }
      return bestDir;
    };

    if (lastPhaseRef.current !== snapshot.phase) {
      lastPhaseRef.current = snapshot.phase;
      setManualOverride(false);

      if (snapshot.phase === 'BUILD') {
        setCameraMode('focus-blue');
        setFocusedDirection(null);
        setZoomStage('island');
        setDesktopCollapsed(false);
        dioramaRef.current?.setCameraMode('focus-blue', true);
      } else if (snapshot.phase === 'COMBAT') {
        setDesktopCollapsed(true);
        const focusTarget = autoFocusDangerDirRef.current
          ? computeHottestCombatDir()
          : 'N';
        setFocusedDirection(focusTarget);
        setZoomStage('direction');
        dioramaRef.current?.setFocusedDirection(focusTarget, 'direction');
      }
    } else if (
      snapshot.phase === 'COMBAT' &&
      autoFocusDangerDirRef.current &&
      !manualCameraOverrideRef.current
    ) {
      const hottest = computeHottestCombatDir();
      setFocusedDirection((prev) => {
        if (prev !== hottest) {
          dioramaRef.current?.setFocusedDirection(hottest, 'direction');
          return hottest;
        }
        return prev;
      });
    }
  }, [pushCombatAlert, setManualOverride]);

  useEffect(() => {
    const container = mountRef.current;
    const engine = engineRef.current;
    if (!container || !engine) return;

    const diorama = new DioramaScene(
      container,
      cloneSimState(engine.getState()),
      initialShadowQualityRef.current,
      {
        onSelectSlot: (sel) => {
          setSelectedSlot(sel);
          diorama.setSelectedSlot(sel);
        },
        onProjectionUpdate: (proj) => {
          setProjection(proj);
        },
        onRotationLockChange: (locked) => {
          setRotationLocked(locked);
        },
        onSwipeToggleIsland: () => {
          toggleIslandMode();
        },
        onManualCameraControl: () => {
          setManualOverride(true);
        },
        onCombatEvent: (evt) => {
          if (evt.type === 'HERO_DEATH') {
            pushCombatAlert('HERO_DEATH', `hero-death-${evt.direction}`, evt.message);
          }
        },
        onContextLossChange: (lost) => {
          setContextLost(lost);
        },
      }
    );

    diorama.setCameraMode('focus-blue', true);
    diorama.setViewportInsets({
      top: hudHeight,
      right: desktopCollapsed ? 0 : 340,
      bottom: mobileSheetHeight,
    });
    dioramaRef.current = diorama;

    const onResize = () => {
      if (!container) return;
      diorama.resize(container.clientWidth, container.clientHeight);
    };
    window.addEventListener('resize', onResize);

    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.25, (now - lastTick) / 1000);
      lastTick = now;
      engine.step(dt * simSpeedRef.current);
      syncFromEngine();
    }, 50);

    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', onResize);
      diorama.dispose();
      dioramaRef.current = null;
    };
  }, [pushCombatAlert, syncFromEngine, toggleIslandMode]);

  useEffect(() => {
    dioramaRef.current?.setViewportInsets({
      top: hudHeight,
      right: desktopCollapsed ? 0 : 340,
      bottom: mobileSheetHeight,
    });
  }, [desktopCollapsed, hudHeight, mobileSheetHeight]);

  useEffect(() => {
    dioramaRef.current?.setDensityTestConfig(densityConfig);
  }, [densityConfig]);

  useEffect(() => {
    dioramaRef.current?.setCourtyardPreviewShowcase(courtyardPreviewShowcase);
  }, [courtyardPreviewShowcase]);

  const handleRotateLeft = useCallback(() => {
    if (dioramaRef.current?.isRotationLocked()) return;
    setRotationStep((prev) => {
      const next = prev - 1;
      const accepted = dioramaRef.current?.setRotationStep(next) ?? true;
      return accepted ? next : prev;
    });
  }, []);

  const handleRotateRight = useCallback(() => {
    if (dioramaRef.current?.isRotationLocked()) return;
    setRotationStep((prev) => {
      const next = prev + 1;
      const accepted = dioramaRef.current?.setRotationStep(next) ?? true;
      return accepted ? next : prev;
    });
  }, []);

  // PC Keyboard Shortcuts: Q/E rotation, Tab island toggle, 1~4 directional focus
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.code === 'Tab') {
        e.preventDefault();
        toggleIslandMode();
        return;
      }
      if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+') {
        e.preventDefault();
        dioramaRef.current?.zoomStepContinuous(0.88);
        return;
      }
      if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') {
        e.preventDefault();
        dioramaRef.current?.zoomStepContinuous(1.14);
        return;
      }
      if (e.repeat) return;
      if (e.code === 'Digit1') {
        handleFocusDirectionToggle('N');
        return;
      }
      if (e.code === 'Digit2') {
        handleFocusDirectionToggle('E');
        return;
      }
      if (e.code === 'Digit3') {
        handleFocusDirectionToggle('S');
        return;
      }
      if (e.code === 'Digit4') {
        handleFocusDirectionToggle('W');
        return;
      }
      if (rotationLocked || dioramaRef.current?.isRotationLocked()) return;
      if (e.code === 'KeyQ') {
        handleRotateLeft();
      } else if (e.code === 'KeyE') {
        handleRotateRight();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleFocusDirectionToggle,
    handleRotateLeft,
    handleRotateRight,
    rotationLocked,
    toggleIslandMode,
  ]);

  const handleShadowQualityCycle = useCallback(() => {
    setShadowQuality((prev) => {
      const next: ShadowQuality =
        prev === 'high' ? 'medium' : prev === 'medium' ? 'low' : 'high';
      dioramaRef.current?.setShadowQuality(next);
      return next;
    });
  }, []);

  const handleSkipPhase = useCallback(() => {
    engineRef.current?.skipToNextPhase();
    syncFromEngine();
  }, [syncFromEngine]);

  const handleToggleReinforcePriority = useCallback(() => {
    engineRef.current?.toggleReinforcePriority('blue');
    syncFromEngine();
  }, [syncFromEngine]);

  const handleToggleAutoArcherTowers = useCallback(() => {
    const eng = engineRef.current;
    if (!eng) return;
    const next = !eng.getState().players.blue.autoInstallArcherTowers;
    eng.setAutoInstallArcherTowers('blue', next);
    syncFromEngine();
  }, [syncFromEngine]);

  const handleBuyTower = useCallback(
    (slotIndex: number) => {
      engineRef.current?.buyTower('blue', slotIndex, 'archer');
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleBuildCourtyardBuilding = useCallback(
    (slotIndex: number, type: CourtyardBuildingType) => {
      engineRef.current?.buildCourtyardBuilding('blue', slotIndex, type);
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleUpgradeBarracks = useCallback(
    (slotIndex: number) => {
      engineRef.current?.upgradeBarracks('blue', slotIndex);
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleSetBarracksOrder = useCallback(
    (slotIndex: number, order: Partial<BarracksOrder>) => {
      engineRef.current?.setBarracksOrder('blue', slotIndex, order);
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleCancelBuildingAction = useCallback(
    (kind: 'TOWER_SLOT' | 'COURTYARD_SLOT', slotIndex: number) => {
      engineRef.current?.cancelBuildingAction('blue', kind, slotIndex);
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleDemolishBuilding = useCallback(
    (kind: 'TOWER_SLOT' | 'COURTYARD_SLOT', slotIndex: number) => {
      engineRef.current?.demolishBuilding('blue', kind, slotIndex);
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleTestWallDamage = useCallback(
    (dir: Direction, dmg: number) => {
      engineRef.current?.applyDirectionAttackDamage('blue', dir, dmg);
      syncFromEngine();
    },
    [syncFromEngine]
  );

  const handleResetGame = useCallback(() => {
    engineRef.current?.reset();
    lastPhaseRef.current = 'BUILD';
    prevBreachedRef.current = {
      blue: { N: false, E: false, S: false, W: false },
      red: { N: false, E: false, S: false, W: false },
    };
    setManualOverride(false);
    setCameraMode('focus-blue');
    setFocusedDirection(null);
    setZoomStage('island');
    setRotationStep(0);
    setRotationLocked(false);
    setSelectedSlot(null);
    dioramaRef.current?.setSelectedSlot(null);
    dioramaRef.current?.setRotationStep(0, true);
    dioramaRef.current?.setCameraMode('focus-blue', true);
    syncFromEngine();
  }, [setManualOverride, syncFromEngine]);

  const expectedIncome = engineRef.current.getExpectedRoundIncome('blue');

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-slate-950">
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />
      {/* Subtle 18% screen-edge vignette overlay (no post-processing) */}
      <div className="pointer-events-none absolute inset-0 z-10 bg-[radial-gradient(ellipse_at_center,rgba(15,23,42,0)_58%,rgba(15,23,42,0.18)_100%)]" />

      {contextLost && (
        <div className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/90 text-sm font-bold text-slate-200">
          3D 그래픽 컨텍스트를 복구하는 중입니다...
        </div>
      )}

      {/* Settlement Summary Card */}
      {simState.phase === 'SETTLEMENT' && simState.players.blue.lastSettlement && (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 md:bottom-8 z-30 flex justify-center px-4">
          <div className="pointer-events-auto w-full max-w-sm rounded-2xl border border-emerald-500/60 bg-slate-950/94 p-4 shadow-2xl space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-emerald-300">
                라운드 {simState.players.blue.lastSettlement.round} 정산 요약
              </h3>
              <button
                type="button"
                onClick={handleSkipPhase}
                className="rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-emerald-500"
              >
                다음 라운드 ({Math.max(0, Math.ceil(simState.phaseTimeRemaining))}s)
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 font-mono-num text-xs">
              <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-400">처치 수</div>
                <div className="font-bold text-white">
                  {simState.players.blue.lastSettlement.kills}기
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-400">받은 피해</div>
                <div className="font-bold text-rose-300">
                  벽 {simState.players.blue.lastSettlement.wallDamageTaken} · 내성{' '}
                  {simState.players.blue.lastSettlement.innerDamageTaken}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
                <div className="text-[10px] text-slate-400">코인 수입</div>
                <div className="font-bold text-amber-300">
                  +{simState.players.blue.lastSettlement.totalGoldEarned}G
                </div>
                <div className="text-[9px] text-slate-400">
                  기본 {simState.players.blue.lastSettlement.baseGoldEarned} + 처치{' '}
                  {simState.players.blue.lastSettlement.killGoldEarned}
                </div>
              </div>
            </div>
            {simState.players.blue.lastSettlement.timeoutTriggered && (
              <div className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200">
                {GAME_CONFIG.combat.maxBattleSec}초 시간 종료 패널티: 잔여 적 체력 비례 피해{' '}
                {simState.players.blue.lastSettlement.timeoutDamageApplied} 적용
              </div>
            )}
          </div>
        </div>
      )}

      {/* Game Over / Max-Round Clear Banner */}
      {simState.phase === 'GAME_OVER' && (
        <div className="absolute inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-700 bg-slate-900 p-6 text-center shadow-2xl space-y-4">
            <h2
              className={`text-xl font-extrabold ${
                simState.winner === 'blue'
                  ? 'text-emerald-300'
                  : simState.winner === 'draw'
                  ? 'text-amber-300'
                  : 'text-rose-300'
              }`}
            >
              {simState.winner === 'draw'
                ? '무승부! (동점 종료)'
                : simState.clearReason === 'SURVIVED_MAX_ROUNDS'
                ? simState.winner === 'blue'
                  ? `승리! ${GAME_CONFIG.combat.npcCombat.maxSurvivalRounds}라운드 내성 체력 우위`
                  : `패배! ${GAME_CONFIG.combat.npcCombat.maxSurvivalRounds}라운드 내성 체력 열세`
                : simState.winner === 'blue'
                ? '승리! 상대 성을 무너뜨렸습니다'
                : '패배! 내성이 파괴되었습니다'}
            </h2>
            <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-800 bg-slate-950/80 p-3 font-mono-num text-xs">
              <div>
                <div className="text-[10px] text-slate-400">도달 라운드</div>
                <div className="font-bold text-white">{simState.round}R</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">누적 처치</div>
                <div className="font-bold text-amber-300">
                  {simState.players.blue.totalKills}기
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-400">남은 내성</div>
                <div className="font-bold text-sky-300">
                  {Math.ceil(simState.players.blue.innerHp)} / {simState.players.blue.innerMaxHp}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={handleResetGame}
              className="w-full rounded-lg bg-sky-600 py-2.5 text-sm font-bold text-white hover:bg-sky-500"
            >
              새 게임 시작
            </button>
          </div>
        </div>
      )}

      <HudOverlay
        simState={simState}
        expectedIncome={expectedIncome}
        cameraMode={cameraMode}
        focusedDirection={focusedDirection}
        zoomStage={zoomStage}
        rotationStep={rotationStep}
        rotationLocked={rotationLocked}
        manualCameraOverride={manualCameraOverride}
        autoFocusDangerDir={autoFocusDangerDir}
        trackCombatCentroid={trackCombatCentroid}
        simSpeed={simSpeed}
        shadowQuality={shadowQuality}
        projection={projection}
        perfStats={perfStats}
        blueDirCounts={blueDirCounts}
        redDirCounts={redDirCounts}
        alerts={alerts}
        onCameraModeChange={handleCameraModeChange}
        onFocusDirectionToggle={handleFocusDirectionToggle}
        onZoomStageChange={handleZoomStageChange}
        onToggleAutoFocusDanger={handleToggleAutoFocusDanger}
        onToggleTrackCombatCentroid={handleToggleTrackCombatCentroid}
        onChangeSimSpeed={handleChangeSimSpeed}
        onRotateLeft={handleRotateLeft}
        onRotateRight={handleRotateRight}
        onShadowQualityCycle={handleShadowQualityCycle}
        onSkipPhase={handleSkipPhase}
        onHeightChange={setHudHeight}
        onRightHudBottomChange={(b) => setDesktopDockTop(b + 8)}
      />

      <DensityTestPanel
        visible={densityPanelVisible}
        config={densityConfig}
        perfStats={perfStats}
        tempoStats={tempoStats}
        aoeEval={aoeEval}
        simSpeed={simSpeed}
        onToggleVisible={() => setDensityPanelVisible((v) => !v)}
        onChangeConfig={setDensityConfig}
        onChangeSimSpeed={handleChangeSimSpeed}
        onRestartFormation={() => dioramaRef.current?.restartDensityFormation()}
      />

      <BuildDock
        simState={simState}
        selectedSlot={selectedSlot}
        desktopCollapsed={desktopCollapsed}
        courtyardPreviewShowcase={courtyardPreviewShowcase}
        onToggleDesktopCollapsed={() => setDesktopCollapsed((v) => !v)}
        onToggleReinforcePriority={handleToggleReinforcePriority}
        onToggleAutoArcherTowers={handleToggleAutoArcherTowers}
        onBuyTower={handleBuyTower}
        onBuildCourtyardBuilding={handleBuildCourtyardBuilding}
        onUpgradeBarracks={handleUpgradeBarracks}
        onSetBarracksOrder={handleSetBarracksOrder}
        onCancelBuildingAction={handleCancelBuildingAction}
        onDemolishBuilding={handleDemolishBuilding}
        onTestWallDamage={handleTestWallDamage}
        onTriggerPathTest={(dir) => dioramaRef.current?.triggerPathTest(dir)}
        onToggleCourtyardPreview={() => setCourtyardPreviewShowcase((v) => !v)}
        onResetGame={handleResetGame}
        onMobileHeightChange={setMobileSheetHeight}
        desktopTopPx={desktopDockTop}
      />
    </main>
  );
}
