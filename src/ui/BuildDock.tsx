import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Hammer,
  ShieldAlert,
  Swords,
  Wrench,
} from 'lucide-react';
import { GAME_CONFIG } from '../sim/configLoader';
import {
  getBarracksProductionForLevel,
  getBarracksUpgradeCostForNextLevel,
} from '../sim/GameEngine';
import { DERIVED_MAP } from '../sim/mapDerived';
import {
  BarracksColumns,
  BarracksOrder,
  CourtyardBuildingType,
  DIRECTION_LABELS,
  DIRECTIONS,
  Direction,
  SimState,
  SlotSelection,
  TOWER_SLOTS_META,
  getCornerTowerStopRule,
  isTowerSlotDisabled,
} from '../sim/types';

interface BuildDockProps {
  simState: SimState;
  selectedSlot: SlotSelection | null;
  desktopCollapsed: boolean;
  courtyardPreviewShowcase: boolean;
  onToggleDesktopCollapsed: () => void;
  onToggleReinforcePriority: () => void;
  onToggleAutoArcherTowers: () => void;
  onBuyTower: (slotIndex: number) => void;
  onBuildCourtyardBuilding: (slotIndex: number, type: CourtyardBuildingType) => void;
  onUpgradeBarracks: (slotIndex: number) => void;
  onSetBarracksOrder: (slotIndex: number, order: Partial<BarracksOrder>) => void;
  onCancelBuildingAction: (kind: 'TOWER_SLOT' | 'COURTYARD_SLOT', slotIndex: number) => void;
  onDemolishBuilding: (kind: 'TOWER_SLOT' | 'COURTYARD_SLOT', slotIndex: number) => void;
  onTestWallDamage: (dir: Direction, dmg: number) => void;
  onTriggerPathTest?: (dir: Direction) => void;
  onToggleCourtyardPreview?: () => void;
  onResetGame: () => void;
  onMobileHeightChange?: (height: number) => void;
  desktopTopPx?: number;
}

const BUILDING_LABELS: Record<CourtyardBuildingType, string> = {
  barracks: '배럭스',
  researchLab: '연구소',
  repairCenter: '수리센터',
};

const COL_LABELS: Record<BarracksColumns, string> = {
  left: '좌(1·2)',
  right: '우(3·4)',
  all: '전체',
};

export const BuildDock: React.FC<BuildDockProps> = ({
  simState,
  selectedSlot,
  desktopCollapsed,
  courtyardPreviewShowcase,
  onToggleDesktopCollapsed,
  onToggleReinforcePriority,
  onToggleAutoArcherTowers,
  onBuyTower,
  onBuildCourtyardBuilding,
  onUpgradeBarracks,
  onSetBarracksOrder,
  onCancelBuildingAction,
  onDemolishBuilding,
  onTestWallDamage,
  onTriggerPathTest,
  onToggleCourtyardPreview,
  onResetGame,
  onMobileHeightChange,
  desktopTopPx = 216,
}) => {
  const [mobileExpanded, setMobileExpanded] = useState(true);
  const [activeTab, setActiveTab] = useState<'slot' | 'catalog'>('slot');
  const mobileSheetRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = mobileSheetRef.current;
    if (!el || !onMobileHeightChange) return;
    const report = () => {
      if (window.innerWidth >= 768) {
        onMobileHeightChange(0);
      } else {
        onMobileHeightChange(Math.ceil(el.getBoundingClientRect().height));
      }
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    window.addEventListener('resize', report);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', report);
    };
  }, [onMobileHeightChange, mobileExpanded]);

  const blue = simState.players.blue;
  const isBuildPhase = simState.phase === 'BUILD';
  const heroEntries = Object.values(GAME_CONFIG.units.heroes);
  const towerEntries = Object.values(GAME_CONFIG.buildings.defenseTowers);
  const prodEntries = Object.values(GAME_CONFIG.buildings.productionBuildings);
  const barracksCfg = GAME_CONFIG.buildings.barracks;

  const builtBarracks = blue.courtyardSlots.filter(
    (s) => s.buildingType === 'barracks'
  );
  const totalDefendProd = builtBarracks
    .filter((s) => s.barracksOrder.mode === 'DEFEND')
    .reduce((sum, s) => sum + getBarracksProductionForLevel(s.level), 0);
  const totalAttackProd = builtBarracks
    .filter((s) => s.barracksOrder.mode === 'ATTACK')
    .reduce((sum, s) => sum + getBarracksProductionForLevel(s.level), 0);
  const nextEmptyCourtyard = blue.courtyardSlots.find((s) => s.buildingType === null);

  const renderSlotDetails = () => {
    if (!selectedSlot) {
      return (
        <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 text-xs text-slate-300 leading-relaxed">
          3D 섬 위의 <strong className="text-sky-300">성벽 타워 슬롯(8칸)</strong>이나{' '}
          <strong className="text-emerald-300">성 안마당 건물 슬롯(8칸)</strong>을 탭/클릭해 선택하세요.
        </div>
      );
    }

    const teamLabel = selectedSlot.team === 'blue' ? '내 성 (파랑)' : '상대 성 (빨강)';
    const isBlueSlot = selectedSlot.team === 'blue';

    if (selectedSlot.kind === 'TOWER_SLOT') {
      const meta = TOWER_SLOTS_META[selectedSlot.index];
      const player = simState.players[selectedSlot.team];
      const slot = player.towerSlots[selectedSlot.index];
      const disabled = isTowerSlotDisabled(player, selectedSlot.index);
      const collapsedAdj = meta.adjacentFaces.filter(
        (d) => player.walls[d].towersDisabled
      );
      const rule = getCornerTowerStopRule();
      const statusText = disabled
        ? `성벽 붕괴(${collapsedAdj.map((d) => DIRECTION_LABELS[d]).join('·')} · 정지)`
        : '가동 가능';
      const canCancel = isBlueSlot && isBuildPhase && slot.thisRoundActions.length > 0;
      const canDemolish =
        isBlueSlot &&
        isBuildPhase &&
        slot.towerType !== null &&
        slot.builtRound !== null &&
        slot.builtRound < simState.round;

      return (
        <div className="rounded-lg border border-sky-500/40 bg-slate-900/90 p-3 text-xs space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-white">
              {teamLabel} · {meta.label} (#{selectedSlot.index + 1})
            </span>
            <span
              className={`font-semibold whitespace-nowrap ${
                disabled ? 'text-rose-400' : 'text-emerald-400'
              }`}
            >
              {statusText}
            </span>
          </div>
          <div className="text-slate-400">
            방어 범위:{' '}
            {meta.isCorner
              ? `${meta.coveredDirections.map((d) => DIRECTION_LABELS[d]).join(' + ')} (모서리 양방향 · 인접 성벽 중 ${rule === 'any' ? '1면' : '2면'} 붕괴 시 정지)`
              : DIRECTION_LABELS[meta.coveredDirections[0]]}
          </div>
          <div className="text-slate-400">
            현재 배치: {slot.towerType ? `${slot.towerType} Lv.${slot.level}` : '비어 있음'}
          </div>
          {isBlueSlot && isBuildPhase && (
            <div className="flex gap-1.5 pt-1">
              {slot.towerType === null ? (
                <button
                  type="button"
                  onClick={() => onBuyTower(selectedSlot.index)}
                  className="flex-1 rounded bg-sky-600 py-1 text-[11px] font-bold text-white hover:bg-sky-500"
                >
                  궁수탑 건설 ({GAME_CONFIG.buildings.defenseTowers.archer.cost}G)
                </button>
              ) : (
                <>
                  {canCancel && (
                    <button
                      type="button"
                      onClick={() => onCancelBuildingAction('TOWER_SLOT', selectedSlot.index)}
                      className="flex-1 rounded border border-amber-500/60 bg-amber-950/50 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-900/50"
                    >
                      건설 취소 (100%)
                    </button>
                  )}
                  {canDemolish && (
                    <button
                      type="button"
                      onClick={() => onDemolishBuilding('TOWER_SLOT', selectedSlot.index)}
                      className="flex-1 rounded border border-rose-500/60 bg-rose-950/50 py-1 text-[11px] font-bold text-rose-200 hover:bg-rose-900/50"
                    >
                      철거 (25% 환급)
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      );
    }

    const cSlot = simState.players[selectedSlot.team].courtyardSlots[selectedSlot.index];
    const canCancel = isBlueSlot && isBuildPhase && cSlot.thisRoundActions.length > 0;
    const canDemolish =
      isBlueSlot &&
      isBuildPhase &&
      cSlot.buildingType !== null &&
      cSlot.builtRound !== null &&
      cSlot.builtRound < simState.round;
    const nextUpCost =
      cSlot.buildingType === 'barracks'
        ? getBarracksUpgradeCostForNextLevel(cSlot.level)
        : Infinity;

    return (
      <div className="rounded-lg border border-emerald-500/40 bg-slate-900/90 p-3 text-xs space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-bold text-white">
            {teamLabel} · 성 안마당 슬롯 #{selectedSlot.index + 1}
          </span>
          {cSlot.buildingType && (
            <span className="font-mono-num text-[11px] font-bold text-emerald-300">
              {BUILDING_LABELS[cSlot.buildingType]} Lv.{cSlot.level}
            </span>
          )}
        </div>
        {!cSlot.buildingType ? (
          isBlueSlot && isBuildPhase ? (
            <div className="grid grid-cols-3 gap-1">
              <button
                type="button"
                onClick={() => onBuildCourtyardBuilding(selectedSlot.index, 'barracks')}
                className="rounded bg-emerald-600 py-1 text-[10px] font-bold text-white hover:bg-emerald-500"
              >
                배럭스 {barracksCfg.buildCost}G
              </button>
              <button
                type="button"
                onClick={() => onBuildCourtyardBuilding(selectedSlot.index, 'researchLab')}
                className="rounded border border-sky-600/70 bg-slate-950 py-1 text-[10px] font-bold text-sky-200 hover:border-sky-400"
              >
                연구소 {GAME_CONFIG.buildings.productionBuildings.researchLab.baseCost}G
              </button>
              <button
                type="button"
                onClick={() => onBuildCourtyardBuilding(selectedSlot.index, 'repairCenter')}
                className="rounded border border-amber-600/70 bg-slate-950 py-1 text-[10px] font-bold text-amber-200 hover:border-amber-400"
              >
                수리 {GAME_CONFIG.buildings.productionBuildings.repairCenter.baseCost}G
              </button>
            </div>
          ) : (
            <div className="text-slate-400">비어 있음</div>
          )
        ) : (
          <div className="space-y-1.5">
            {cSlot.buildingType === 'barracks' && (
              <div className="text-[11px] text-slate-300">
                생산량: {getBarracksProductionForLevel(cSlot.level)}기/R ·{' '}
                {cSlot.barracksOrder.mode === 'DEFEND' ? '방어' : '공격'} ({cSlot.barracksOrder.direction} ·{' '}
                {COL_LABELS[cSlot.barracksOrder.columns]})
              </div>
            )}
            {isBlueSlot && isBuildPhase && (
              <div className="flex gap-1.5">
                {cSlot.buildingType === 'barracks' &&
                  Number.isFinite(nextUpCost) && (
                    <button
                      type="button"
                      onClick={() => onUpgradeBarracks(selectedSlot.index)}
                      className="flex-1 rounded bg-emerald-600 py-1 text-[10px] font-bold text-white hover:bg-emerald-500"
                    >
                      강화 Lv.{cSlot.level + 1} ({nextUpCost}G)
                    </button>
                  )}
                {canCancel && (
                  <button
                    type="button"
                    onClick={() => onCancelBuildingAction('COURTYARD_SLOT', selectedSlot.index)}
                    className="rounded border border-amber-500/60 bg-amber-950/50 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-amber-900/50"
                  >
                    취소
                  </button>
                )}
                {canDemolish && (
                  <button
                    type="button"
                    onClick={() => onDemolishBuilding('COURTYARD_SLOT', selectedSlot.index)}
                    className="rounded border border-rose-500/60 bg-rose-950/50 px-2 py-1 text-[10px] font-bold text-rose-200 hover:bg-rose-900/50"
                  >
                    철거
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  const renderPanelContent = () => (
    <div className="flex flex-col gap-3 overflow-y-auto pr-0.5">
      {/* Tabs */}
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-900 p-1 border border-slate-800">
        <button
          type="button"
          onClick={() => setActiveTab('slot')}
          className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
            activeTab === 'slot'
              ? 'bg-sky-600 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Hammer className="h-3.5 w-3.5" />
          전술 & 슬롯
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('catalog')}
          className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-bold transition-colors whitespace-nowrap ${
            activeTab === 'catalog'
              ? 'bg-sky-600 text-white'
              : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          <Swords className="h-3.5 w-3.5" />
          설정 수치 도감
        </button>
      </div>

      {activeTab === 'slot' ? (
        <>
          {/* Step 3-A′ Temporary Dev Panel: Towers + Barracks Production & Orders */}
          <div className="rounded-lg border border-sky-500/40 bg-slate-900/90 p-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-sky-200">
                8개 슬롯 모두 기본 궁수탑 임시 자동 설치
              </span>
              <button
                type="button"
                onClick={onToggleAutoArcherTowers}
                className={`rounded-md border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap transition-colors ${
                  blue.autoInstallArcherTowers
                    ? 'border-emerald-400 bg-emerald-500/25 text-emerald-200'
                    : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                {blue.autoInstallArcherTowers ? 'ON (10.24m)' : 'OFF'}
              </button>
            </div>

            <div className="border-t border-slate-800 pt-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-bold text-slate-200">
                  배럭스 병력 ({builtBarracks.length}/{GAME_CONFIG.buildings.castle.courtyardBuildingRules.maxPerType.barracks})
                </span>
                <span className="font-mono-num text-sky-300 font-bold">
                  방어 {totalDefendProd} · 공격 {totalAttackProd}기
                </span>
              </div>

              {isBuildPhase && nextEmptyCourtyard && (
                <button
                  type="button"
                  onClick={() => onBuildCourtyardBuilding(nextEmptyCourtyard.index, 'barracks')}
                  className="w-full rounded border border-emerald-600/80 bg-emerald-950/60 py-1 text-[11px] font-bold text-emerald-200 hover:bg-emerald-900/60"
                >
                  + 빈 슬롯(#{nextEmptyCourtyard.index + 1})에 배럭스 건설 ({barracksCfg.buildCost}G)
                </button>
              )}

              {builtBarracks.length === 0 ? (
                <div className="rounded border border-slate-800 bg-slate-950/80 px-2 py-1.5 text-[10px] text-slate-400">
                  건설된 배럭스가 없습니다. 안마당 슬롯을 클릭하거나 위 버튼으로 건설하세요.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {builtBarracks.map((slot) => {
                    const prod = getBarracksProductionForLevel(slot.level);
                    const upCost = getBarracksUpgradeCostForNextLevel(slot.level);
                    const canCancel = isBuildPhase && slot.thisRoundActions.length > 0;
                    const canDemolish =
                      isBuildPhase && slot.builtRound !== null && slot.builtRound < simState.round;
                    return (
                      <div
                        key={slot.index}
                        className="rounded border border-slate-800 bg-slate-950/90 p-1.5 space-y-1 text-[10px]"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-emerald-300">
                            슬롯 #{slot.index + 1} · Lv.{slot.level} ({prod}기)
                          </span>
                          <div className="flex items-center gap-1">
                            {isBuildPhase && Number.isFinite(upCost) && (
                              <button
                                type="button"
                                onClick={() => onUpgradeBarracks(slot.index)}
                                className="rounded bg-emerald-700 px-1.5 py-0.5 font-bold text-white hover:bg-emerald-600"
                              >
                                +{upCost}G
                              </button>
                            )}
                            {canCancel && (
                              <button
                                type="button"
                                onClick={() => onCancelBuildingAction('COURTYARD_SLOT', slot.index)}
                                className="rounded border border-amber-500/50 px-1 py-0.5 text-amber-200"
                              >
                                취소
                              </button>
                            )}
                            {canDemolish && (
                              <button
                                type="button"
                                onClick={() => onDemolishBuilding('COURTYARD_SLOT', slot.index)}
                                className="rounded border border-rose-500/50 px-1 py-0.5 text-rose-200"
                              >
                                철거
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-[68px_1fr] gap-1 items-center">
                          <button
                            type="button"
                            disabled={!isBuildPhase}
                            onClick={() =>
                              onSetBarracksOrder(slot.index, {
                                mode: slot.barracksOrder.mode === 'DEFEND' ? 'ATTACK' : 'DEFEND',
                              })
                            }
                            className={`rounded py-0.5 font-bold ${
                              slot.barracksOrder.mode === 'DEFEND'
                                ? 'bg-sky-700 text-white'
                                : 'bg-rose-700 text-white'
                            } disabled:opacity-60`}
                          >
                            {slot.barracksOrder.mode === 'DEFEND' ? '방어 모드' : '공격 출격'}
                          </button>
                          <div className="flex gap-0.5">
                            {DIRECTIONS.map((d) => (
                              <button
                                key={d}
                                type="button"
                                disabled={!isBuildPhase}
                                onClick={() => onSetBarracksOrder(slot.index, { direction: d })}
                                className={`flex-1 rounded py-0.5 font-bold ${
                                  slot.barracksOrder.direction === d
                                    ? 'bg-slate-200 text-slate-950'
                                    : 'border border-slate-700 text-slate-400'
                                } disabled:opacity-60`}
                              >
                                {d}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1">
                          {(['left', 'right', 'all'] as const).map((col) => (
                            <button
                              key={col}
                              type="button"
                              disabled={!isBuildPhase}
                              onClick={() => onSetBarracksOrder(slot.index, { columns: col })}
                              className={`rounded py-0.5 font-semibold ${
                                slot.barracksOrder.columns === col
                                  ? 'border border-sky-400 bg-sky-900/60 text-sky-100'
                                  : 'border border-slate-800 text-slate-400'
                              } disabled:opacity-60`}
                            >
                              {COL_LABELS[col]}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {renderSlotDetails()}

          {/* 4-Direction Wall Status */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-200">내 성 4면 성벽 상태</span>
              <span className="font-mono-num text-[11px] text-slate-400">
                매 라운드 {GAME_CONFIG.buildings.castle.wallMaxHpPerSide} 복구
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {DIRECTIONS.map((dir) => {
                const wall = blue.walls[dir];
                const pct = Math.max(0, (wall.hp / wall.maxHp) * 100);
                return (
                  <div
                    key={dir}
                    className="rounded-md border border-slate-800 bg-slate-950/80 px-2.5 py-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between font-bold">
                      <span className="text-slate-200">{DIRECTION_LABELS[dir]}</span>
                      <span
                        className={`font-mono-num ${
                          wall.breached ? 'text-amber-400' : 'text-sky-300'
                        }`}
                      >
                        {wall.breached ? '붕괴' : `${Math.ceil(wall.hp)}`}
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 w-full overflow-hidden rounded-sm bg-slate-800">
                      <div
                        className={wall.breached ? 'h-full bg-amber-500/40' : 'h-full bg-sky-400'}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Reinforcement Priority Toggle */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-slate-200">방어병력 타 방향 지원 기준</span>
            </div>
            <button
              type="button"
              onClick={onToggleReinforcePriority}
              className="flex w-full items-center justify-between rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-100 hover:border-sky-500"
            >
              <span className="flex items-center gap-1.5">
                <ShieldAlert className="h-3.5 w-3.5 text-sky-400" />
                {blue.reinforcePriority === 'NEAREST'
                  ? '가장 가까운 방향 우선'
                  : '성 체력 위협 최대 방향 우선'}
              </span>
              <span className="text-[11px] text-sky-400">전환</span>
            </button>
            <div className="flex items-center justify-between text-[11px] text-slate-400 font-mono-num">
              <span>
                인접면 이동:{' '}
                {(
                  DERIVED_MAP.adjacentSupportDistance /
                  DERIVED_MAP.defenderCrossDirectionSpeed
                ).toFixed(1)}
                초 ({DERIVED_MAP.defenderCrossDirectionSpeed.toFixed(1)}m/s)
              </span>
              <span>
                반대면 이동:{' '}
                {(
                  DERIVED_MAP.oppositeSupportDistance /
                  DERIVED_MAP.oppositeDirectionSpeed
                ).toFixed(1)}
                초 ({DERIVED_MAP.oppositeDirectionSpeed.toFixed(1)}m/s)
              </span>
            </div>
          </div>

          {/* Sandbox Verification Controls */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1 font-bold text-amber-300">
                <Wrench className="h-3.5 w-3.5" />
                성벽 단계 / 타워 정지 테스트
              </span>
              <button
                type="button"
                onClick={onResetGame}
                className="text-[11px] font-semibold text-slate-400 hover:text-white"
              >
                초기화
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {DIRECTIONS.map((dir) => (
                <button
                  key={dir}
                  type="button"
                  onClick={() => onTestWallDamage(dir, 160)}
                  className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1.5 text-[11px] font-semibold text-slate-200 hover:border-amber-500 hover:text-amber-300 whitespace-nowrap"
                >
                  {DIRECTION_LABELS[dir]} 성벽 -160
                </button>
              ))}
            </div>
            {onTriggerPathTest && (
              <div className="pt-1 space-y-1.5 border-t border-slate-800">
                <div className="text-[11px] font-semibold text-sky-300">
                  곡선 길 4레인 이동 테스트
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {DIRECTIONS.map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => onTriggerPathTest(dir)}
                      className="rounded-md border border-sky-700/70 bg-slate-950 px-1.5 py-1 text-[11px] font-bold text-sky-200 hover:border-sky-400 hover:text-white whitespace-nowrap"
                    >
                      {dir} 길
                    </button>
                  ))}
                </div>
              </div>
            )}
            {onToggleCourtyardPreview && (
              <div className="pt-1 border-t border-slate-800">
                <button
                  type="button"
                  onClick={onToggleCourtyardPreview}
                  className={`flex w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                    courtyardPreviewShowcase
                      ? 'border-emerald-500 bg-emerald-950/60 text-emerald-200'
                      : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-emerald-500'
                  }`}
                >
                  <span>안마당 건물 외형 미리보기</span>
                  <span>{courtyardPreviewShowcase ? '샘플 배치 ON' : '빈 기단'}</span>
                </button>
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="space-y-3 text-xs">
          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-1.5">
            <div className="font-bold text-sky-300">방어타워 (Lv.1~8 · 4/7레벨 진화)</div>
            {towerEntries.map((t) => (
              <div key={t.id} className="flex items-center justify-between text-slate-300">
                <span>{t.name}</span>
                <span className="font-mono-num text-amber-300">{t.cost}G</span>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-1.5">
            <div className="font-bold text-emerald-300">안마당 건물 (8칸)</div>
            <div className="flex items-center justify-between text-slate-300">
              <span>{barracksCfg.name} (최대 4기 · Lv.1~8)</span>
              <span className="font-mono-num text-amber-300">{barracksCfg.buildCost}G~</span>
            </div>
            {prodEntries.map((p) => (
              <div key={p.id} className="flex items-center justify-between text-slate-300">
                <span>{p.name}</span>
                <span className="font-mono-num text-amber-300">{p.baseCost}G~</span>
              </div>
            ))}
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-3 space-y-1.5">
            <div className="font-bold text-rose-300">영웅 7종 (4단계 도입)</div>
            {heroEntries.map((h) => (
              <div key={h.id} className="border-b border-slate-800/70 pb-1 last:border-0 last:pb-0">
                <div className="flex items-center justify-between font-semibold text-slate-200">
                  <span>{h.name}</span>
                  <span className="font-mono-num text-amber-300">
                    {h.defenseCost}G / {h.mercenaryCost}G
                  </span>
                </div>
                <div className="text-[11px] text-slate-400">{h.role}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside
        className="hidden md:flex fixed right-3.5 bottom-3.5 z-20 flex-col items-end pointer-events-none"
        style={{ top: `${Math.max(176, desktopTopPx)}px` }}
      >
        <button
          type="button"
          onClick={onToggleDesktopCollapsed}
          className="pointer-events-auto mb-2 rounded-lg border border-slate-700 bg-slate-950/90 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-900 shadow-lg whitespace-nowrap"
        >
          {desktopCollapsed ? '빌드/전술 패널 열기' : '패널 접기'}
        </button>

        {!desktopCollapsed && (
          <div className="pointer-events-auto flex w-80 flex-1 flex-col overflow-hidden rounded-xl border border-slate-700/80 bg-slate-950/92 p-3.5 shadow-2xl">
            {renderPanelContent()}
          </div>
        )}
      </aside>

      <section
        ref={mobileSheetRef}
        className="md:hidden fixed inset-x-2 bottom-2 z-20 flex flex-col rounded-xl border border-slate-700/80 bg-slate-950/92 shadow-2xl"
      >
        <button
          type="button"
          onClick={() => setMobileExpanded((v) => !v)}
          className="flex items-center justify-between px-4 py-2.5 text-xs font-bold text-slate-100"
        >
          <span>
            {selectedSlot
              ? selectedSlot.kind === 'TOWER_SLOT'
                ? `${TOWER_SLOTS_META[selectedSlot.index].label} 타워 슬롯 #${selectedSlot.index + 1}`
                : `안마당 슬롯 #${selectedSlot.index + 1}`
              : '빌드 · 전술 메뉴'}
          </span>
          {mobileExpanded ? (
            <ChevronDown className="h-4 w-4 text-slate-400" />
          ) : (
            <ChevronUp className="h-4 w-4 text-slate-400" />
          )}
        </button>

        {mobileExpanded && (
          <div className="max-h-[42vh] overflow-y-auto px-3 pb-3">
            {renderPanelContent()}
          </div>
        )}
      </section>
    </>
  );
};
