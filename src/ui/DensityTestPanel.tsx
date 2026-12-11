import React, { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CircleDot,
  Clock,
  Crosshair,
  EyeOff,
  FlaskConical,
  Pause,
  Play,
  RotateCcw,
  Shield,
  Users,
} from 'lucide-react';
import {
  AoeEvaluationResult,
  AoeRingId,
  DensityTempoStats,
  DensityTestConfig,
  FormationPreset,
  HeroRangePreviewId,
  TowerRangePreviewId,
} from '../render/densityTest';
import { RenderStats } from '../render/DioramaScene';
import { computeCombatMetrics } from '../sim/combatMetrics';
import { GAME_CONFIG } from '../sim/configLoader';
import {
  DERIVED_MAP,
  LaneCountOption,
  computeDerivedMapForScale,
} from '../sim/mapDerived';
import { DIRECTION_LABELS, DIRECTIONS, Direction } from '../sim/types';

interface DensityTestPanelProps {
  visible: boolean;
  config: DensityTestConfig;
  perfStats: RenderStats;
  tempoStats: DensityTempoStats;
  aoeEval: AoeEvaluationResult;
  simSpeed: number;
  onToggleVisible: () => void;
  onChangeConfig: (next: DensityTestConfig) => void;
  onChangeSimSpeed: (speed: number) => void;
  onRestartFormation: () => void;
}

const SPEED_OPTIONS = [
  { value: 0, label: '정지' },
  { value: 0.25, label: '0.25x' },
  { value: 0.5, label: '0.5x' },
  { value: 1, label: '1x' },
  { value: 2, label: '2x' },
] as const;

const PRESET_ITEMS: { id: FormationPreset; label: string; laneOverride?: LaneCountOption }[] = [
  { id: 'cluster', label: '뭉치기 (중앙 1열)' },
  { id: 'spread4', label: '4열 분산', laneOverride: 4 },
  { id: 'spread6', label: '6열 분산', laneOverride: 6 },
  { id: 'front_back', label: '전열 + 후열' },
];

const AOE_ITEMS: { id: AoeRingId; label: string }[] = [
  { id: 'none', label: '끔' },
  { id: 'narrow', label: `좁은 ${GAME_CONFIG.aoe.rings.narrow.radius}m` },
  { id: 'medium', label: `중간 ${GAME_CONFIG.aoe.rings.medium.radius}m` },
  { id: 'wide', label: `넓은 ${GAME_CONFIG.aoe.rings.wide.radius}m` },
];

export const DensityTestPanel: React.FC<DensityTestPanelProps> = ({
  visible,
  config,
  perfStats,
  tempoStats,
  aoeEval,
  simSpeed,
  onToggleVisible,
  onChangeConfig,
  onChangeSimSpeed,
  onRestartFormation,
}) => {
  const [showTimingTable, setShowTimingTable] = useState(true);

  const update = (patch: Partial<DensityTestConfig>) => {
    onChangeConfig({ ...config, ...patch });
  };

  const derived = computeDerivedMapForScale(DERIVED_MAP.castleScale, config.laneCount);
  const combatMetrics = computeCombatMetrics();

  if (!visible) {
    return (
      <div className="fixed bottom-14 left-2.5 md:bottom-3.5 md:left-3.5 z-20 flex items-center gap-2">
        <button
          type="button"
          onClick={onToggleVisible}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-950/92 px-2.5 py-1.5 text-xs font-bold text-amber-300 shadow-lg hover:bg-slate-900"
        >
          <FlaskConical className="h-3.5 w-3.5" />
          전술 배치 / 테스트
        </button>
      </div>
    );
  }

  const firstPass =
    tempoStats.firstContactSec !== null ? tempoStats.firstContactSec >= 10 : null;
  const eightyPass =
    tempoStats.eightyPctEngagedSec !== null ? tempoStats.eightyPctEngagedSec >= 14 : null;

  return (
    <section className="fixed bottom-14 left-2.5 md:bottom-3.5 md:left-3.5 z-20 w-[316px] sm:w-[336px] max-h-[calc(100vh-140px)] overflow-y-auto rounded-xl border border-amber-500/40 bg-slate-950/94 p-3 shadow-2xl text-xs space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-extrabold text-amber-300">
          <FlaskConical className="h-3.5 w-3.5" />
          <span>전술 배치 & 밀집 테스트</span>
          <span className="font-mono-num text-[10px] font-semibold text-slate-400">
            (scale {derived.castleScale})
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleVisible}
          title="개발용 패널 숨기기"
          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-semibold text-slate-300 hover:text-white"
        >
          <EyeOff className="h-3 w-3" />
          숨기기
        </button>
      </div>

      {/* Perf readout */}
      <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 font-mono-num text-[11px]">
        <span className="inline-flex items-center gap-1 text-emerald-300 font-bold">
          <Activity className="h-3 w-3" />
          {perfStats.fps} FPS
        </span>
        <span className="text-slate-300">Calls: {perfStats.calls}</span>
        <span className="text-slate-300">
          Tris: {perfStats.triangles.toLocaleString()}
        </span>
      </div>

      {/* Time Speed Controls (Pause + 0.25x / 0.5x / 1x / 2x) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-300">
          <span className="inline-flex items-center gap-1 font-bold">
            <Clock className="h-3 w-3 text-amber-400" />
            시간 조절 (일시정지 중 카메라·AOE 가능)
          </span>
          <button
            type="button"
            onClick={onRestartFormation}
            disabled={!config.enabled}
            className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200 hover:border-amber-400 disabled:opacity-40"
          >
            <RotateCcw className="h-2.5 w-2.5" />
            재배치
          </button>
        </div>
        <div className="grid grid-cols-5 gap-1">
          {SPEED_OPTIONS.map((opt) => {
            const active = Math.abs(simSpeed - opt.value) < 0.01;
            return (
              <button
                key={opt.label}
                type="button"
                onClick={() => onChangeSimSpeed(opt.value)}
                className={`inline-flex items-center justify-center gap-0.5 rounded-md py-1 text-[11px] font-bold transition-colors ${
                  active
                    ? opt.value === 0
                      ? 'bg-rose-500 text-white'
                      : 'bg-amber-500 text-slate-950'
                    : 'border border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                }`}
              >
                {opt.value === 0 ? <Pause className="h-2.5 w-2.5" /> : null}
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Lane Count (4 or 6) & Formation Presets */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between text-[11px] text-slate-300">
          <span className="font-bold">배치 프리셋 & 열 수</span>
          <div className="inline-flex rounded-md border border-slate-700 bg-slate-900 p-0.5">
            {([4, 6] as LaneCountOption[]).map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() =>
                  update({
                    laneCount: cnt,
                    preset: cnt === 6 && config.preset === 'spread4'
                      ? 'spread6'
                      : cnt === 4 && config.preset === 'spread6'
                      ? 'spread4'
                      : config.preset,
                    enabled: true,
                  })
                }
                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                  config.laneCount === cnt
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {cnt}열
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1">
          {PRESET_ITEMS.map((item) => {
            const active = config.preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() =>
                  update({
                    enabled: true,
                    preset: item.id,
                    laneCount: item.laneOverride ?? config.laneCount,
                    attackerCount: 60,
                    defenderCount: 30,
                    heroCount: 6,
                  })
                }
                className={`rounded-md border px-2 py-1 text-[11px] font-bold text-left transition-colors ${
                  active
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* AOE Preview Ring + Live Hit Counts */}
      <div className="space-y-1 rounded-lg border border-slate-800 bg-slate-900/75 p-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="inline-flex items-center gap-1 font-bold text-slate-200">
            <CircleDot className="h-3 w-3 text-orange-400" />
            AOE 범위 링 표시
          </span>
          <span className="font-mono-num text-[10px] text-slate-400">최대 밀집 지점</span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {AOE_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => update({ aoePreview: item.id })}
              className={`rounded py-1 text-[10px] font-bold ${
                config.aoePreview === item.id
                  ? 'bg-orange-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between pt-0.5 font-mono-num text-[10px] text-slate-300">
          <span className="text-orange-300">좁은: {aoeEval.narrowHits}기</span>
          <span className="text-yellow-300">중간: {aoeEval.mediumHits}기</span>
          <span className="text-sky-300">넓은: {aoeEval.wideHits}기</span>
        </div>
      </div>

      {/* Tower & Ranged Hero Range Ring Toggle */}
      <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/75 p-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-sky-200">
            <Crosshair className="h-3 w-3 text-sky-400" />
            타워·원거리 영웅 사거리 링
          </span>
          <button
            type="button"
            onClick={() => update({ showRangeRings: !config.showRangeRings })}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
              config.showRangeRings
                ? 'border-sky-400 bg-sky-500/25 text-sky-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            {config.showRangeRings ? '표시 ON' : '표시 OFF'}
          </button>
        </div>

        {config.showRangeRings && (
          <div className="space-y-1 pt-0.5">
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'archer', label: `궁수탑 ${combatMetrics.archerRangeM}m` },
                  { id: 'crossbow', label: `석궁탑 ${combatMetrics.crossbowRangeM}m` },
                  { id: 'ballista', label: `발리스터 ${combatMetrics.ballistaRangeM}m` },
                ] as { id: TowerRangePreviewId; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => update({ towerRangePreview: item.id })}
                  className={`rounded py-1 text-[10px] font-bold ${
                    config.towerRangePreview === item.id
                      ? 'bg-sky-500 text-slate-950'
                      : 'border border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  { id: 'priest', label: '사제 6m' },
                  { id: 'mage', label: '마법사 7m' },
                  { id: 'warlock', label: '흑마 8m' },
                ] as { id: HeroRangePreviewId; label: string }[]
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => update({ heroRangePreview: item.id })}
                  className={`rounded py-1 text-[10px] font-bold ${
                    config.heroRangePreview === item.id
                      ? 'bg-amber-400 text-slate-950'
                      : 'border border-slate-700 bg-slate-950 text-slate-300 hover:text-white'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="text-[10px] text-slate-400 font-mono-num">
              중앙타워 노란 링({combatMetrics.centralTowerRangeM}m · 최외곽 +1.5m) 상시 동시 표시
            </div>
          </div>
        )}
      </div>

      {/* Tower Coverage Toggle + Ground Ring Legend + 4-Lane Coverage Table */}
      <div className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/75 p-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-200">
            <Crosshair className="h-3 w-3 text-amber-400" />
            tower coverage
          </span>
          <button
            type="button"
            onClick={() => update({ showTowerCoverage: !config.showTowerCoverage })}
            className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${
              config.showTowerCoverage
                ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
            }`}
          >
            {config.showTowerCoverage ? '표시 ON' : '표시 OFF'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono-num text-[10px]">
          <span className="text-sky-400 font-bold">
            ● 궁수탑 {combatMetrics.archerRangeM}m
          </span>
          <span className="text-yellow-400 font-bold">
            ● 석궁탑 {combatMetrics.crossbowRangeM}m
          </span>
          <span className="text-orange-400 font-bold">
            ● 발리스터 {combatMetrics.ballistaRangeM}m
          </span>
        </div>

        {config.showTowerCoverage && (
          <div className="space-y-1 rounded border border-slate-800 bg-slate-950/90 p-1.5 font-mono-num text-[10px]">
            <div className="text-[9px] text-slate-400">
              바닥 숫자 = 각 열(1.5m·8.0m) 닿는 타워 수 [궁수 / 석궁 / 발리스터]
            </div>
            {(['wallFront', 'rangedHeroLine'] as const).map((probeId) => {
              const rows = combatMetrics.coverageRows.filter((r) => r.probeId === probeId);
              if (rows.length === 0) return null;
              return (
                <div key={probeId} className="space-y-0.5 pt-0.5 border-t border-slate-800/80 first:border-t-0 first:pt-0">
                  <div className="font-sans text-[10px] font-bold text-slate-300">
                    {rows[0].probeLabel}
                  </div>
                  {rows.map((row) => (
                    <div key={`${probeId}_${row.towerTierId}`} className="flex items-center justify-between gap-1">
                      <span className="text-slate-300">
                        {row.towerLabel} ({row.newRangeM}m)
                      </span>
                      <span className="text-slate-400">
                        기존 [{row.oldLaneHits.join('/')}] →{' '}
                        <span className="font-bold text-emerald-300">
                          [{row.newLaneHits.join('/')}]
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Combat Timing Standard Reference Table */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2 space-y-1.5">
        <button
          type="button"
          onClick={() => setShowTimingTable((v) => !v)}
          className="flex w-full items-center justify-between text-[11px] font-bold text-amber-200"
        >
          <span>전투 시간 기준표 (1.9b 설정 기준)</span>
          <span className="text-[10px] text-slate-400">
            {showTimingTable ? '접기 ▲' : '펼치기 ▼'}
          </span>
        </button>

        {showTimingTable && (
          <div className="space-y-2 pt-0.5 text-[10px] font-mono-num">
            {/* 1. Approach time & speed */}
            <div className="space-y-0.5">
              <div className="flex justify-between font-sans font-bold text-slate-300">
                <span>1) 접근 시간 (거리 {combatMetrics.approachLengthM}m)</span>
                <span className="text-amber-300">기준 {combatMetrics.baseApproachTimeSec}s</span>
              </div>
              <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 rounded border border-slate-800 bg-slate-950/90 px-1.5 py-1 text-slate-300">
                {combatMetrics.approachRows.map((row) => (
                  <div key={row.id} className="flex justify-between">
                    <span>
                      {row.label} ({row.multiplier}×)
                    </span>
                    <span className="text-white">
                      {row.timeSec}s · {row.speedMps.toFixed(2)}m/s
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* 2. Confirmed Courtyard Support Speed Multipliers by Unit */}
            <div className="space-y-0.5">
              <div className="flex justify-between font-sans font-bold text-slate-300">
                <span>2) 안마당 지원 이동 (십자길 {combatMetrics.crossroadWidthM}m)</span>
                <span className="text-slate-400">
                  계수 {combatMetrics.adjacentTimeFactor} ({combatMetrics.adjacentTargetSec}s / {combatMetrics.oppositeTargetSec}s)
                </span>
              </div>
              <div className="space-y-0.5 rounded border border-slate-800 bg-slate-950/90 px-1.5 py-1">
                <div className="flex justify-between text-[9px] text-slate-400 pb-0.5 border-b border-slate-800">
                  <span>경로: 인접 {combatMetrics.courtyardAdjacentDistM}m · 반대 {combatMetrics.courtyardOppositeDistM}m</span>
                  <span>경고 &gt;{combatMetrics.speedWarningMultiplier}×</span>
                </div>
                {combatMetrics.unitSupportRows.map((row) => (
                  <div
                    key={row.id}
                    className="flex items-center justify-between gap-1"
                  >
                    <span className="truncate text-slate-300">
                      {row.label} ({row.multiplier}×)
                    </span>
                    <span
                      className={`inline-flex items-center gap-0.5 whitespace-nowrap font-bold ${
                        row.exceedsOwnWarning ? 'text-rose-400' : 'text-emerald-300'
                      }`}
                    >
                      인접 {row.adjacentRatioVsOwn}× · 반대 {row.oppositeRatioVsOwn}×
                      {row.exceedsOwnWarning && <AlertTriangle className="h-2.5 w-2.5" />}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* 3. Pre-contact firing time */}
            <div className="space-y-0.5">
              <div className="flex justify-between font-sans font-bold text-slate-300">
                <span>3) 접촉 전 사격 시간</span>
                <span className="text-slate-400">기준 ÷ {combatMetrics.baseSoldierSpeedMps}m/s</span>
              </div>
              <div className="space-y-0.5 rounded border border-slate-800 bg-slate-950/90 px-1.5 py-1">
                {combatMetrics.preContactFiringRows.map((row) => (
                  <div key={row.id} className="flex items-center justify-between gap-1">
                    <span className="truncate text-slate-300">
                      {row.label} ({row.rangeM}m)
                    </span>
                    <span className="whitespace-nowrap text-sky-300 font-bold">
                      {row.id === 'central'
                        ? `${row.rawFiringSec}s (성벽밖 ${row.effectiveOutsideWallSec}s)`
                        : `${row.rawFiringSec}s`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Tempo Verification Stats */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/75 p-2 space-y-1">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-bold text-slate-200">전투 템포 측정</span>
          <span className="font-mono-num text-[10px] text-slate-400">
            경과 {tempoStats.elapsedSec.toFixed(1)}s · 교전 {Math.round(tempoStats.engagedRatio * 100)}%
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 font-mono-num text-[10px]">
          <div className="rounded border border-slate-800 bg-slate-950/90 px-2 py-1">
            <div className="text-slate-400">첫 접촉 (≥10s)</div>
            <div className="mt-0.5 flex items-center justify-between font-bold">
              <span className="text-white">
                {tempoStats.firstContactSec !== null
                  ? `${tempoStats.firstContactSec.toFixed(1)}s`
                  : '진격 중'}
              </span>
              {firstPass !== null && (
                <span className={firstPass ? 'text-emerald-400' : 'text-rose-400'}>
                  {firstPass ? '통과' : '미달'}
                </span>
              )}
            </div>
          </div>
          <div className="rounded border border-slate-800 bg-slate-950/90 px-2 py-1">
            <div className="text-slate-400">80% 교전 (≥14s)</div>
            <div className="mt-0.5 flex items-center justify-between font-bold">
              <span className="text-white">
                {tempoStats.eightyPctEngagedSec !== null
                  ? `${tempoStats.eightyPctEngagedSec.toFixed(1)}s`
                  : '대기 중'}
              </span>
              {eightyPass !== null && (
                <span className={eightyPass ? 'text-emerald-400' : 'text-rose-400'}>
                  {eightyPass ? '통과' : '미달'}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Direction Selector */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-[11px] text-slate-300">
          <span className="font-bold">방향 선택</span>
          <span className="font-mono-num text-slate-400">
            폭 {derived.approachWidth}m · 간격 {derived.laneSpacing}m
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {DIRECTIONS.map((dir: Direction) => (
            <button
              key={dir}
              type="button"
              onClick={() => update({ direction: dir, enabled: true })}
              className={`rounded-md py-1 text-[11px] font-bold transition-colors ${
                config.direction === dir
                  ? 'bg-amber-500 text-slate-950'
                  : 'border border-slate-700 bg-slate-900 text-slate-300 hover:text-white'
              }`}
            >
              {DIRECTION_LABELS[dir]}
            </button>
          ))}
        </div>
      </div>

      {/* Sliders */}
      <div className="space-y-1.5">
        <div>
          <div className="flex justify-between text-[11px] font-semibold">
            <span className="text-rose-300">공격 유닛 (병사/원거리/거인)</span>
            <span className="font-mono-num text-white">{config.attackerCount} / 120</span>
          </div>
          <input
            type="range"
            min={0}
            max={120}
            step={1}
            value={config.attackerCount}
            onChange={(e) =>
              update({ attackerCount: Number(e.target.value), enabled: true })
            }
            className="w-full accent-rose-500 cursor-pointer"
          />
        </div>

        <div>
          <div className="flex justify-between text-[11px] font-semibold">
            <span className="text-sky-300">방어 유닛 (병사 0.8m)</span>
            <span className="font-mono-num text-white">{config.defenderCount} / 60</span>
          </div>
          <input
            type="range"
            min={0}
            max={60}
            step={1}
            value={config.defenderCount}
            onChange={(e) =>
              update({ defenderCount: Number(e.target.value), enabled: true })
            }
            className="w-full accent-sky-500 cursor-pointer"
          />
        </div>

        <div>
          <div className="flex justify-between text-[11px] font-semibold">
            <span className="text-amber-300">영웅 (높이 1.4m)</span>
            <span className="font-mono-num text-white">{config.heroCount} / 10</span>
          </div>
          <input
            type="range"
            min={0}
            max={10}
            step={1}
            value={config.heroCount}
            onChange={(e) =>
              update({ heroCount: Number(e.target.value), enabled: true })
            }
            className="w-full accent-amber-400 cursor-pointer"
          />
        </div>
      </div>

      {/* Separation & Start/Stop */}
      <div className="flex items-center justify-between gap-2 pt-0.5">
        <button
          type="button"
          onClick={() =>
            update({ separationEnabled: !config.separationEnabled, enabled: true })
          }
          className={`flex-1 inline-flex items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-bold border ${
            config.separationEnabled
              ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
              : 'border-slate-700 bg-slate-900 text-slate-400'
          }`}
        >
          <Shield className="h-3 w-3" />
          겹침 방지: {config.separationEnabled ? 'ON' : 'OFF'}
        </button>

        <button
          type="button"
          onClick={() => update({ enabled: !config.enabled })}
          className={`inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${
            config.enabled
              ? 'bg-sky-600 text-white hover:bg-sky-500'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          {config.enabled ? <Play className="h-3 w-3" /> : <Users className="h-3 w-3" />}
          {config.enabled ? '실행 중' : '시작'}
        </button>
      </div>
    </section>
  );
};
