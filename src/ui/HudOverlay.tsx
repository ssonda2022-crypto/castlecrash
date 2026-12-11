import React, { useEffect, useRef } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Clock,
  Coins,
  Compass,
  Crosshair,
  FastForward,
  Moon,
  Pause,
  SlidersHorizontal,
  Sun,
  ZoomIn,
} from 'lucide-react';
import {
  CameraViewMode,
  OverlayProjection,
  RenderStats,
  ZoomStage,
} from '../render/DioramaScene';
import { ShadowQuality } from '../render/lighting';
import {
  DIRECTION_LABELS,
  DIRECTIONS,
  Direction,
  Phase,
  PlayerState,
  SimState,
} from '../sim/types';

export interface CombatAlertToast {
  id: number;
  kind: 'WALL_BREACH' | 'HERO_DEATH';
  message: string;
}

interface HudOverlayProps {
  simState: SimState;
  expectedIncome: number;
  cameraMode: CameraViewMode;
  focusedDirection: Direction | null;
  zoomStage: ZoomStage;
  rotationStep: number;
  rotationLocked?: boolean;
  manualCameraOverride: boolean;
  autoFocusDangerDir: boolean;
  trackCombatCentroid: boolean;
  simSpeed: number;
  shadowQuality: ShadowQuality;
  projection: OverlayProjection | null;
  perfStats: RenderStats;
  blueDirCounts: Record<Direction, { ally: number; enemy: number }>;
  redDirCounts: Record<Direction, { ally: number; enemy: number }>;
  alerts: CombatAlertToast[];
  onCameraModeChange: (mode: CameraViewMode) => void;
  onFocusDirectionToggle: (dir: Direction) => void;
  onZoomStageChange: (stage: ZoomStage) => void;
  onToggleAutoFocusDanger: () => void;
  onToggleTrackCombatCentroid: () => void;
  onChangeSimSpeed: (speed: number) => void;
  onRotateLeft: () => void;
  onRotateRight: () => void;
  onShadowQualityCycle: () => void;
  onSkipPhase: () => void;
  onHeightChange?: (height: number) => void;
  onRightHudBottomChange?: (bottomPx: number) => void;
}

const PHASE_LABELS: Record<Phase, string> = {
  BUILD: '빌드 페이즈',
  COMBAT: '전투 페이즈',
  SETTLEMENT: '정산',
  GAME_OVER: '게임 종료',
};

const TOP_FACING_BY_STEP = ['북(N)', '서(W)', '남(S)', '동(E)'] as const;

function formatTime(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function CastleStatusStrip({ player }: { player: PlayerState }) {
  const isBlue = player.team === 'blue';
  const innerPct = Math.max(0, Math.min(100, (player.innerHp / player.innerMaxHp) * 100));

  return (
    <div className="flex-1 min-w-[155px] rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5">
      <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
        <span className={isBlue ? 'text-sky-300' : 'text-rose-300'}>
          {isBlue ? '내 성 (파랑)' : '상대 성 (빨강)'}
        </span>
        <span className="font-mono-num text-slate-100">
          {Math.ceil(player.innerHp)} / {player.innerMaxHp}
        </span>
      </div>
      <div className="mt-1 h-2 w-full overflow-hidden rounded-sm bg-slate-800">
        <div
          className={`h-full transition-all duration-150 ${
            isBlue ? 'bg-sky-500' : 'bg-rose-500'
          }`}
          style={{ width: `${innerPct}%` }}
        />
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-1">
        {DIRECTIONS.map((dir) => {
          const wall = player.walls[dir];
          const ratio = wall.maxHp > 0 ? wall.hp / wall.maxHp : 0;
          const pct = Math.max(0, Math.min(100, ratio * 100));
          const barColor = wall.breached
            ? 'bg-rose-500/40'
            : ratio < 0.35
            ? 'bg-orange-400'
            : ratio < 0.7
            ? 'bg-amber-300'
            : 'bg-stone-200';
          return (
            <div key={dir} className="flex flex-col">
              <div className="flex items-center justify-between text-[9px] font-mono-num leading-none">
                <span className={wall.breached ? 'text-amber-400 font-bold' : 'text-slate-400'}>
                  {dir}
                </span>
                <span className={wall.breached ? 'text-amber-400' : 'text-slate-300'}>
                  {wall.breached ? '붕괴' : Math.ceil(wall.hp)}
                </span>
              </div>
              <div className="mt-0.5 h-1 w-full overflow-hidden rounded-xs bg-slate-800">
                <div
                  className={`h-full transition-all duration-150 ${barColor}`}
                  style={{ width: `${wall.breached ? 100 : pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface OppositeSummaryCardProps {
  player: PlayerState;
  counts: Record<Direction, { ally: number; enemy: number }>;
  npcIncomingDirs: Direction[];
  isCombat: boolean;
  hideOpponentBuild: boolean;
  onSwitchToIsland: () => void;
}

const OppositeSummaryCard: React.FC<OppositeSummaryCardProps> = ({
  player,
  counts,
  npcIncomingDirs,
  isCombat,
  hideOpponentBuild,
  onSwitchToIsland,
}) => {
  const isBlue = player.team === 'blue';
  const dangerDirs = DIRECTIONS.filter((dir) => {
    const wall = player.walls[dir];
    const ratio = wall.maxHp > 0 ? wall.hp / wall.maxHp : 0;
    const c = counts[dir];
    return (
      wall.breached ||
      ratio < 0.4 ||
      (!hideOpponentBuild && c.enemy > c.ally) ||
      (isCombat && npcIncomingDirs.includes(dir))
    );
  });

  return (
    <button
      type="button"
      onClick={onSwitchToIsland}
      title="클릭하여 이 섬으로 전환 (Tab / 스와이프)"
      className={`pointer-events-auto text-left w-[212px] sm:w-[238px] rounded-xl border px-2.5 py-2 shadow-xl transition-colors ${
        isBlue
          ? 'border-sky-500/45 bg-slate-950/90 hover:border-sky-400'
          : 'border-rose-500/45 bg-slate-950/90 hover:border-rose-400'
      }`}
    >
      <div className="flex items-center justify-between gap-2 text-[11px] font-extrabold">
        <span className={isBlue ? 'text-sky-300' : 'text-rose-300'}>
          {isBlue ? '내 성 요약 (숨김)' : '상대 성 요약 (숨김)'}
        </span>
        <span className="font-mono-num text-slate-200">
          {Math.ceil(player.innerHp)}/{player.innerMaxHp}
        </span>
      </div>

      {dangerDirs.length > 0 && (
        <div className="mt-1 flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 animate-pulse">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span>위험: {dangerDirs.map((d) => d).join('·')} 방면</span>
        </div>
      )}

      <div className="mt-1.5 grid grid-cols-2 gap-1">
        {DIRECTIONS.map((dir) => {
          const wall = player.walls[dir];
          const pct = Math.max(0, Math.round((wall.hp / wall.maxHp) * 100));
          const c = counts[dir];
          const isDanger = dangerDirs.includes(dir);
          return (
            <div
              key={dir}
              className={`rounded border px-1.5 py-1 text-[10px] ${
                isDanger
                  ? 'border-rose-500/70 bg-rose-950/50 animate-pulse'
                  : 'border-slate-800 bg-slate-900/80'
              }`}
            >
              <div className="flex items-center justify-between font-bold">
                <span className={isDanger ? 'text-rose-300' : 'text-slate-300'}>
                  {dir}
                </span>
                <span className="font-mono-num text-slate-200">
                  {wall.breached ? '붕괴' : `${pct}%`}
                </span>
              </div>
              <div className="mt-0.5 flex items-center justify-between font-mono-num text-[9px] text-slate-400">
                <span className="text-sky-300">아 {hideOpponentBuild ? '?' : c.ally}</span>
                <span className="text-rose-300">적 {hideOpponentBuild ? '?' : c.enemy}</span>
              </div>
            </div>
          );
        })}
      </div>
    </button>
  );
};

export const HudOverlay: React.FC<HudOverlayProps> = ({
  simState,
  expectedIncome,
  cameraMode,
  focusedDirection,
  zoomStage,
  rotationStep,
  rotationLocked = false,
  manualCameraOverride,
  autoFocusDangerDir,
  trackCombatCentroid,
  simSpeed,
  shadowQuality,
  projection,
  perfStats,
  blueDirCounts,
  redDirCounts,
  alerts,
  onCameraModeChange,
  onFocusDirectionToggle,
  onZoomStageChange,
  onToggleAutoFocusDanger,
  onToggleTrackCombatCentroid,
  onChangeSimSpeed,
  onRotateLeft,
  onRotateRight,
  onShadowQualityCycle,
  onSkipPhase,
  onHeightChange,
  onRightHudBottomChange,
}) => {
  const headerRef = useRef<HTMLElement | null>(null);
  const rightSubRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const report = () => {
      onHeightChange?.(Math.ceil(el.getBoundingClientRect().height));
      if (rightSubRef.current && onRightHudBottomChange) {
        onRightHudBottomChange(Math.ceil(rightSubRef.current.getBoundingClientRect().bottom));
      }
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    if (rightSubRef.current) ro.observe(rightSubRef.current);
    return () => ro.disconnect();
  }, [onHeightChange, onRightHudBottomChange]);

  const blue = simState.players.blue;
  const red = simState.players.red;
  const npcDirs = simState.nextNpcWave.directions.map((d) => DIRECTION_LABELS[d]).join(', ');

  const qualityLabel =
    shadowQuality === 'high' ? '고' : shadowQuality === 'medium' ? '중' : '저';

  const normalizedStep = ((rotationStep % 4) + 4) % 4;
  const topFacingLabel = TOP_FACING_BY_STEP[normalizedStep];

  const activePlayer = cameraMode === 'focus-blue' ? blue : red;
  const activeCounts = cameraMode === 'focus-blue' ? blueDirCounts : redDirCounts;
  const hiddenPlayer = cameraMode === 'focus-blue' ? red : blue;
  const hiddenCounts = cameraMode === 'focus-blue' ? redDirCounts : blueDirCounts;
  const isCombat = simState.phase === 'COMBAT';

  return (
    <>
      {/* Clickable N/E/S/W Direction Markers on the Visible Island */}
      {projection &&
        DIRECTIONS.map((dir, idx) => {
          const pos =
            cameraMode === 'focus-blue'
              ? projection.blueDirections[dir]
              : projection.redDirections[dir];
          const isFocused = focusedDirection === dir && zoomStage !== 'island';
          if (!pos.visible) return null;
          return (
            <button
              key={dir}
              type="button"
              onClick={() => onFocusDirectionToggle(dir)}
              title={`${DIRECTION_LABELS[dir]} 방향 포커스 전환 (키보드 ${idx + 1})`}
              className={`pointer-events-auto cursor-pointer absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-md px-2 py-0.5 text-[11px] font-extrabold shadow-md transition-transform hover:scale-105 ${
                isFocused
                  ? 'bg-amber-400 text-slate-950 border border-amber-200 ring-2 ring-amber-300/60'
                  : cameraMode === 'focus-blue'
                  ? 'bg-slate-950/88 text-sky-300 border border-sky-500/60 hover:border-sky-300'
                  : 'bg-slate-950/88 text-rose-300 border border-rose-500/60 hover:border-rose-300'
              }`}
              style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
            >
              {idx + 1}·{DIRECTION_LABELS[dir]}
            </button>
          );
        })}

      {/* Top HUD Bar */}
      <header
        ref={headerRef}
        className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col gap-1.5 p-2 sm:p-3"
      >
        <div className="pointer-events-auto flex flex-col gap-2 rounded-xl border border-slate-700/80 bg-slate-950/92 px-3 py-2 shadow-xl">
          {/* Row 1: Round/Timer/Gold + Island Switch + Zoom Stage + Rotation */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-extrabold tracking-tight text-white whitespace-nowrap">
                  캐슬 클래시
                </span>
                <span className="text-slate-600">·</span>
                <span className="font-mono-num text-xs font-bold text-slate-200 whitespace-nowrap">
                  R{simState.round}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-amber-300 whitespace-nowrap">
                  {simState.timeOfDay === 'DAY' ? (
                    <Sun className="h-3.5 w-3.5" />
                  ) : (
                    <Moon className="h-3.5 w-3.5 text-indigo-300" />
                  )}
                  {simState.timeOfDay === 'DAY' ? '낮' : '밤'}
                </span>
              </div>

              <span
                className={`rounded-md px-2 py-0.5 text-xs font-bold whitespace-nowrap ${
                  simState.phase === 'BUILD'
                    ? 'bg-sky-500/20 text-sky-300'
                    : simState.phase === 'COMBAT'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-emerald-500/20 text-emerald-300'
                }`}
              >
                {PHASE_LABELS[simState.phase]}
              </span>

              <span className="inline-flex items-center gap-1 font-mono-num text-sm font-bold text-white whitespace-nowrap">
                <Clock className="h-3.5 w-3.5 text-slate-400" />
                {formatTime(simState.phaseTimeRemaining)}
              </span>

              <div className="flex items-center gap-1 font-bold text-amber-300 whitespace-nowrap text-xs">
                <Coins className="h-3.5 w-3.5 text-amber-400" />
                <span className="font-mono-num text-sm">{blue.gold}G</span>
                <span className="font-mono-num text-[11px] font-medium text-slate-400">
                  (+{expectedIncome}G)
                </span>
              </div>

              <div className="hidden xl:flex items-center gap-1 text-xs text-slate-300 whitespace-nowrap">
                <Compass className="h-3.5 w-3.5 text-amber-400" />
                <span>다음 NPC:</span>
                <strong className="text-amber-300">{npcDirs}</strong>
                <span className="font-mono-num text-slate-400">
                  ({simState.nextNpcWave.totalCount}기)
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {/* 90-degree 4-way View Rotation */}
              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  disabled={rotationLocked}
                  onClick={onRotateLeft}
                  title="반시계 90° 회전 (Q)"
                  aria-label="반시계 90도 회전"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:pointer-events-none"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="px-1.5 font-mono-num text-[11px] font-bold text-amber-300 whitespace-nowrap">
                  상단:{topFacingLabel}
                </span>
                <button
                  type="button"
                  disabled={rotationLocked}
                  onClick={onRotateRight}
                  title="시계 90° 회전 (E)"
                  aria-label="시계 90도 회전"
                  className="flex h-7 w-7 items-center justify-center rounded-md text-slate-200 hover:bg-slate-800 hover:text-white disabled:opacity-40 disabled:pointer-events-none"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              {/* Island Isolation Toggle (내 성 / 상대 성 only) */}
              <div
                className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5"
                title="섬 전환 (Tab / 가로 스와이프)"
              >
                <button
                  type="button"
                  onClick={() => onCameraModeChange('focus-blue')}
                  className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap ${
                    cameraMode === 'focus-blue'
                      ? 'bg-sky-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  내 성
                </button>
                <button
                  type="button"
                  onClick={() => onCameraModeChange('focus-red')}
                  className={`rounded-md px-2.5 py-1 text-xs font-bold transition-colors whitespace-nowrap ${
                    cameraMode === 'focus-red'
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  상대 성
                </button>
              </div>

              {/* 3-Step Zoom Stage */}
              <div className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5">
                <button
                  type="button"
                  onClick={() => onZoomStageChange('island')}
                  className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    zoomStage === 'island'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  섬 전체
                </button>
                <button
                  type="button"
                  onClick={() => onZoomStageChange('direction')}
                  className={`inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    zoomStage === 'direction'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Crosshair className="h-3 w-3" />
                  방향{focusedDirection ? `(${focusedDirection})` : ''}
                </button>
                <button
                  type="button"
                  onClick={() => onZoomStageChange('closeup')}
                  className={`inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    zoomStage === 'closeup'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <ZoomIn className="h-3 w-3" />
                  근접
                </button>
              </div>

              <button
                type="button"
                onClick={() => onChangeSimSpeed(simSpeed === 0 ? 1 : 0)}
                title="일시정지 / 재개"
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs font-bold whitespace-nowrap ${
                  simSpeed === 0
                    ? 'border-rose-500/70 bg-rose-500/20 text-rose-200'
                    : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                }`}
              >
                <Pause className="h-3.5 w-3.5" />
                {simSpeed === 0 ? '정지됨' : `${simSpeed}x`}
              </button>

              <button
                type="button"
                onClick={onShadowQualityCycle}
                title="그림자/화질 옵션"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs font-semibold text-slate-200 hover:bg-slate-800 whitespace-nowrap"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-slate-400" />
                {qualityLabel}
              </button>

              <button
                type="button"
                onClick={onSkipPhase}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 whitespace-nowrap"
              >
                <FastForward className="h-3.5 w-3.5" />
                다음 페이즈
              </button>
            </div>
          </div>

          {/* Row 2: Inner Castle (1000) & 4-Side Wall HP Bars */}
          <div className="flex flex-wrap items-stretch gap-2">
            <CastleStatusStrip player={blue} />
            <CastleStatusStrip player={red} />
          </div>

          {/* Row 3: Combat / Active Island N·E·S·W Direction Chips + Auto Danger Focus */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 min-w-0">
            <div className="flex flex-wrap items-center gap-1 min-w-0">
              {DIRECTIONS.map((dir) => {
                const wall = activePlayer.walls[dir];
                const ratio = wall.maxHp > 0 ? wall.hp / wall.maxHp : 0;
                const c = activeCounts[dir];
                const isDanger =
                  wall.breached ||
                  ratio < 0.4 ||
                  c.enemy > c.ally ||
                  (isCombat && simState.nextNpcWave.directions.includes(dir));
                const isFocused = focusedDirection === dir && zoomStage !== 'island';
                return (
                  <button
                    key={dir}
                    type="button"
                    onClick={() => onFocusDirectionToggle(dir)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap transition-colors ${
                      isFocused
                        ? 'border-amber-300 bg-amber-400 text-slate-950'
                        : isDanger
                        ? 'border-rose-500/80 bg-rose-950/70 text-rose-200 animate-pulse'
                        : 'border-slate-700 bg-slate-900/90 text-slate-200 hover:border-slate-500'
                    }`}
                  >
                    <span>{DIRECTION_LABELS[dir]}</span>
                    <span
                      className={`font-mono-num text-[10px] ${
                        isFocused ? 'text-slate-900' : 'text-sky-300'
                      }`}
                    >
                      아{c.ally}
                    </span>
                    <span
                      className={`font-mono-num text-[10px] ${
                        isFocused ? 'text-rose-950' : 'text-rose-300'
                      }`}
                    >
                      적{c.enemy}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onToggleTrackCombatCentroid}
                title="방향·근접 줌 상태에서 교전 중인 유닛 중심으로 카메라 부드럽게 이동"
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-bold whitespace-nowrap transition-colors ${
                  trackCombatCentroid
                    ? 'border-sky-500/70 bg-sky-500/20 text-sky-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                교전 중심 추적: {trackCombatCentroid ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                onClick={onToggleAutoFocusDanger}
                title="전투 중 교전/위협이 가장 큰 방향으로 카메라 자동 이동"
                className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap transition-colors ${
                  autoFocusDangerDir && !manualCameraOverride
                    ? 'border-amber-500/70 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-slate-200'
                }`}
              >
                위험 자동 이동: {autoFocusDangerDir ? 'ON' : 'OFF'}
                {autoFocusDangerDir && manualCameraOverride ? ' (수동해제)' : ''}
              </button>
            </div>
          </div>
        </div>

        {/* Sub-strip: Live Perf + Controls + Opposite Island Summary Card */}
        <div className="flex items-start justify-between gap-2 px-0.5">
          <div className="flex flex-col gap-1.5 items-start">
            <OppositeSummaryCard
              player={hiddenPlayer}
              counts={hiddenCounts}
              npcIncomingDirs={simState.nextNpcWave.directions}
              isCombat={simState.phase === 'COMBAT'}
              hideOpponentBuild={
                simState.phase === 'BUILD' && hiddenPlayer.team === 'red'
              }
              onSwitchToIsland={() =>
                onCameraModeChange(
                  cameraMode === 'focus-blue' ? 'focus-red' : 'focus-blue'
                )
              }
            />

            {/* Combat Edge Notifications (Wall Breach / Hero Death) */}
            {alerts.length > 0 && (
              <div className="flex flex-col gap-1">
                {alerts.map((a) => (
                  <div
                    key={a.id}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-bold shadow-lg ${
                      a.kind === 'WALL_BREACH'
                        ? 'border-rose-500/80 bg-rose-950/92 text-rose-200'
                        : 'border-amber-500/80 bg-amber-950/92 text-amber-200'
                    }`}
                  >
                    {a.message}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div ref={rightSubRef} className="flex flex-col items-end gap-1">
            <div className="inline-flex items-center gap-2 rounded-md border border-slate-800 bg-slate-950/88 px-2 py-0.5 font-mono-num text-[11px] text-slate-200">
              <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
                <Activity className="h-3 w-3" />
                {perfStats.fps} FPS
              </span>
              <span className="text-slate-500">|</span>
              <span>Calls {perfStats.calls}</span>
              <span className="text-slate-500">|</span>
              <span>Tris {perfStats.triangles.toLocaleString()}</span>
            </div>

            <div className="hidden sm:flex items-center gap-1 rounded-md bg-slate-950/80 px-2 py-0.5 text-[11px] text-slate-400">
              <span>
                Tab: 섬 전환 · 1~4/방위 클릭: 방향 포커스 · +/-: 연속 줌 · Q/E: 90° 회전
                {manualCameraOverride ? ' · 수동 시점' : ''}
              </span>
            </div>
          </div>
        </div>
      </header>
    </>
  );
};
