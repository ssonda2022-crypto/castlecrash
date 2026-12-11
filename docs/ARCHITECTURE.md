# 아키텍처 문서 (ARCHITECTURE)

기준 시점: 3-A‴ 완료 + 인수인계 검증 장치(`verify:all`) 구성 상태

---

## 1. 폴더 구조

```text
/
├─ package.json                # npm 스크립트 (dev, build, lint, verify:all)
├─ tsconfig.json               # TypeScript 컴파일 옵션 (noEmit)
├─ vite.config.ts              # Vite 번들러 설정
├─ index.html                  # 웹 엔트리 HTML
├─ metadata.json               # 앱 메타데이터
├─ config/                     # 정적 게임 데이터·밸런스 정본 JSON (12개)
│  ├─ aoe.json
│  ├─ art.json
│  ├─ bots.json
│  ├─ buildings.json
│  ├─ combat.json
│  ├─ economy.json
│  ├─ heroAssets.json
│  ├─ heroSkills.json
│  ├─ map.json
│  ├─ research.json
│  ├─ units.json
│  └─ waves.json
├─ docs/
│  ├─ ARCHITECTURE.md          # 본 문서 (모듈·경계·데이터 흐름·검증)
│  ├─ BALANCE_STATE.md         # 핵심 수치·통과 기준·최신 매트릭스·노브
│  ├─ DECISIONS.md             # 설계/밸런스 결정 로그
│  ├─ retest_list.md           # 재측정 항목 및 3-A′/3-A″/3-A‴ 기준치 이력
│  └─ golden_results.json      # verify:all 기준 골든 스냅샷 및 허용 오차
└─ src/
   ├─ main.tsx                 # React 마운트 엔트리
   ├─ index.css                # Tailwind CSS 진입점
   ├─ App.tsx                  # 엔진·DioramaScene·UI 연결 루프 (50ms tick)
   ├─ input/
   │  └─ PointerController.ts  # 마우스/터치 팬·줌·회전·슬롯 피킹 제어
   ├─ render/
   │  ├─ DioramaScene.ts       # Three.js WebGL 씬·카메라·쌍둥이 섬·이펙트 관리
   │  ├─ geometry.ts           # 섬/성벽/타워/안마당 건물 3D 지오메트리 빌더
   │  ├─ combatVisuals.ts      # SimState 기반 병사/투사체/사망 이펙트 메시 동기화
   │  ├─ densityTest.ts        # 3D 밀집·템포·AOE·사거리 디버그 시뮬/시각화
   │  ├─ lighting.ts           # 낮/밤 조명·그림자 품질 프리셋
   │  └─ materials.ts          # 팔레트 기반 재질 생성/해제
   ├─ ui/
   │  ├─ HudOverlay.tsx        # 상단 HUD, 방향 인디케이터, 전투 알림 토스트
   │  ├─ BuildDock.tsx         # 타워/안마당 건설·배럭스 명령·개발용 도감 패널
   │  └─ DensityTestPanel.tsx  # 밀집/사거리/AOE 디버그 패널
   └─ sim/
      ├─ types.ts              # 시뮬레이션 상태·유닛·건물·정산·선택 타입
      ├─ configLoader.ts       # /config/*.json 12개 정적 임포트 및 GAME_CONFIG 노출
      ├─ mapDerived.ts         # castleScale 기반 맵 치수·속도·웨이포인트 파생 계산
      ├─ pathSampler.ts        # Catmull-Rom 2D 경로 샘플러 및 중앙타워 사거리 파생
      ├─ supportPath.ts        # 안마당 십자길 지원 이동 경로 및 이동 스테퍼
      ├─ GameEngine.ts         # 헤드리스 게임 상태 머신·경제·전투·정산 코어
      ├─ BotController.ts      # 6종 봇 아키타입 빌드/배럭스/연구 의사결정기
      ├─ combatMetrics.ts      # 접근/지원 속도·타워/영웅 사거리 계측 스냅샷
      ├─ headlessVerify.ts     # 구조·경제·NPC 단독·매치업·스윕 헤드리스 실행기
      └─ verifyAll.ts          # 2-워커 병렬 전체 검증 + golden_results.json 비교/출력
```

---

## 2. 모듈 책임

### `src/sim/` (시뮬레이션 및 검증)
| 모듈 | 책임 |
|---|---|
| `types.ts` | `SimState`, `PlayerState`, `TowerSlotState`, `CourtyardSlotState`, `CombatUnitState`, `UnitAsset`, `RoundSettlementSummary` 등 핵심 상태 타입 및 `TOWER_SLOTS_META`, `isTowerSlotDisabled` 정의. |
| `configLoader.ts` | `/config/*.json` 12개 파일을 정적 임포트하여 `GAME_CONFIG` 읽기 전용 객체로 노출. |
| `mapDerived.ts` | `map.json`의 `baseCastle`과 `castleScale`, `combat.json`의 `approachTimeSec` 등을 조합해 `DERIVED_MAP`, `PERIMETER_TOWER_COORDS`, `COURTYARD_SLOT_COORDS` 파생. |
| `pathSampler.ts` | 순수 TS Catmull-Rom 2D 스플라인 호장 테이블(`ARC_TABLES`), 방향별 성벽 접촉 거리(`getCurveLengthToWallContact`), 4면×4열 성벽 접촉점(`getWallContactPoints`), 중앙 기본타워 파생 사거리(`getCentralTowerDerivedRange`) 제공(순수 상수 결과 메모이제이션). |
| `supportPath.ts` | 안마당 십자길 지원 경로(`buildCourtyardSupportPath`), 지원 상태 생성(`createSupportTransitState`), 웨이포인트 이동(`stepSupportTransit`) 담당. |
| `GameEngine.ts` | `BUILD → COMBAT → SETTLEMENT → GAME_OVER` 페이즈 루프, 타워/안마당 건설·업그레이드·취소·철거, 일꾼/마나/연구/영웅 해금, NPC 웨이브 및 배럭스 공격병 스폰, 고정 틱(`0.05s`) 전투·지원·타워·`mopUp`·타임아웃 정산, 시야 차폐 뷰(`getVisiblePlayerView`) 제공. |
| `BotController.ts` | `balanced`, `turtle`, `rush`, `tower_rush`, `econ_boom`, `econ_safe` 6종 봇이 `GameEngine` 공용 API만 호출하여 건설·일꾼·연구소·연구·배럭스 명령을 수행. |
| `combatMetrics.ts` | 접근 시간, 안마당/외곽 지원 이동 속도 비교, 타워/영웅 선제 사격 시간, 레인 커버리지 스냅샷 계산(UI 도감/디버그용). |
| `headlessVerify.ts` | `verifyWallLayout`, `verifyCentralTowerCoverage`, `verifyEconomyRules`, `runSoloNpcBot`, `runBotMatchup`, `runManaAndSnowballProfile`, CLI(`--matchups`, `--sweep`, `--sweepResearch`, `--manaCurve` 등) 제공. |
| `verifyAll.ts` | `verify:all` 실행 엔트리. 불변식 3종 검증 후 CPU 코어 수 기반 워커 풀(`child_process.fork`)로 NPC 단독 7종(20시드) + 10개 매치업(각 100판) 병렬 수행, 회수 기간 계산, `/docs/golden_results.json` 허용 오차 검증 및 갱신. |

### `src/render/`, `src/input/`, `src/ui/`, `src/App.tsx`
| 모듈 | 책임 |
|---|---|
| `DioramaScene.ts` | Three.js `WebGLRenderer`, 파랑/빨강 쌍둥이 섬 배치, 가시 섬 컬링(시뮬은 계속), 3단계 카메라 줌(`island`/`direction`/`closeup`), 90° 스냅 회전, 슬롯 피킹·하이라이트, 투영 좌표 계산. |
| `geometry.ts` | 섬 다각형·3단 절벽, 4면 성벽 4단계 손상 모델(`intact`/`damaged`/`critical`/`breached`), 타워/배럭스/연구소/수리센터 임시 모델 생성. |
| `combatVisuals.ts` | `SimState` 유닛/투사체/사망 이벤트를 읽어 3D 메시 풀을 보간·동기화. |
| `densityTest.ts` | 독립 실행형 밀집/대형/AOE/사거리 시각화 및 템포 계측 샌드박스. |
| `lighting.ts` / `materials.ts` | `art.json` 팔레트 기반 낮/밤 조명·그림자 품질(`low=512`/`medium=1024`/`high=2048`) 및 재질 캐시 관리. |
| `PointerController.ts` | 마우스 드래그/휠/핀치 줌/탭 선택을 `DioramaScene` 카메라·피킹 호출로 변환. |
| `HudOverlay.tsx` | 라운드/페이즈/낮·밤/골드·예상 수입/내성·성벽 HP, 섬 전환·카메라 회전·배속, 전투 알림 토스트 표시. |
| `BuildDock.tsx` | 선택 슬롯 건설·업그레이드·취소·철거, 배럭스 공격/방어·방향·열 명령, 임시 토글/개발 도감/테스트 버튼 제공. |
| `DensityTestPanel.tsx` | `densityTest.ts` 제어 및 기준표 확인용 오버레이 패널. |
| `App.tsx` | `GameEngine` 인스턴스 소유, `50ms` 타이머로 `engine.step(dt * simSpeed)` 구동, `structuredClone` 스냅샷으로 React 상태 및 `DioramaScene` 동기화, 전투 시 위험 방향 자동 포커스. |

---

## 3. `sim ↔ render` 경계

- **설계 원칙**: `src/sim/` 코어는 DOM 및 Three.js에 의존하지 않아 Node.js 환경에서 헤드리스로 결정적 실행이 가능해야 함.
- **순수 헤드리스 보장 모듈**: `GameEngine.ts`, `BotController.ts`, `types.ts`, `configLoader.ts`, `mapDerived.ts`, `pathSampler.ts`, `supportPath.ts`는 `three` 및 브라우저 DOM API(`window`, `document`)를 일절 임포트하지 않음.
- **현재 예외(경계 침범/테스트 결합)**:
  1. `src/sim/combatMetrics.ts`: 1행에서 `../render/geometry`의 `COURTYARD_CROSSROAD_WIDTH`, `TOWER_PAD_COORDS`를 임포트함(`geometry.ts`는 `three`에 의존).
  2. `src/sim/headlessVerify.ts`: 1~3행에서 `verifyWallLayout()` 3D 박스 검증을 위해 `three`, `../render/geometry`, `../render/materials`를 임포트함(`GameEngine` 경로 자체는 Three.js 미사용).

---

## 4. 데이터 흐름 (`상태 → 공용 API → 엔진 → 렌더`)

```text
[입력 주체]
  ├─ UI/포인터 (BuildDock / HudOverlay / PointerController → App.tsx 핸들러)
  └─ 봇 (BotController.runBotBuildTurn)
        │
        ▼ (공용 API 호출 — 봇/UI 동일 규칙)
[GameEngine 공용 API]
  ├─ 건설/경제: buyTower, buildCourtyardBuilding, buildBarracks,
  │             upgradeCourtyardBuilding, upgradeBarracks, upgradeResearchLab,
  │             cancelTower, cancelCourtyardAction, cancelBuildingAction, demolishBuilding,
  │             setBarracksOrder, hireWorker, buyResearch, unlockHero,
  │             grantDispatchIncome, revokeDispatchIncome
  ├─ 상태/진행: step(dt), skipToNextPhase(), reset(), getState(),
  │             getVisiblePlayerView(viewer, target), getExpectedRoundIncome(team)
  └─ 설정 토글: setReinforcePriority, toggleReinforcePriority, setAutoInstallArcherTowers
        │
        ▼ (내부 상태 변경)
[SimState (players.blue / players.red, phase, round, nextNpcWave)]
        │
        ├─(Headless)──────────────────────────▶ headlessVerify / verifyAll 통계 집계
        │
        └─(Browser: App.tsx syncFromEngine)──▶ structuredClone(engine.getState())
                                                 ├─▶ React UI (HudOverlay / BuildDock)
                                                 └─▶ DioramaScene.setSimState()
                                                       ├─ 성벽 손상/타워/안마당 슬롯 반영
                                                       └─ CombatVisualsManager.update()
```

---

## 5. `config/*.json` 파일별 역할표

| 파일 | 역할 | 주요 참조처 |
|---|---|---|
| `aoe.json` | AOE 미리보기 링 반경(`narrow 2.0 / medium 3.5 / wide 6.0`) 및 색상 | `densityTest.ts`, `DensityTestPanel.tsx` |
| `art.json` | 낮/밤 색상 팔레트, 조명 강도/각도, 안개 밀도, 카메라 `fov(27)`/`pitchDeg(46)` | `lighting.ts`, `materials.ts`, `DioramaScene.ts` |
| `bots.json` | 6종 봇(`balanced`, `turtle`, `rush`, `tower_rush`, `econ_boom`, `econ_safe`) 목표 타워·배럭스 비율·일꾼/연구소 타이밍·연구 우선순위 | `BotController.ts` |
| `buildings.json` | 성 내성/성벽 HP, 타워 8슬롯 메타, 중앙 기본타워, 방어 타워(`archer`/`cannon`/`arcane`), 배럭스 Lv1~8 비용/생산량, 연구소·수리센터 비용 | `GameEngine.ts`, `BotController.ts`, `types.ts`, `combatMetrics.ts`, `BuildDock.tsx` |
| `combat.json` | `approachTimeSec(8.0)`, `maxBattleSec(60)`, 병종별 접근 계수, 지원 이동(`1.5s` 지연, `1.1x`/`1.5x`, 십자길), 피해 감소식(`defenseScale=100`), 교전·분리·`mopUp` 규칙 | `GameEngine.ts`, `mapDerived.ts`, `supportPath.ts`, `pathSampler.ts` |
| `economy.json` | 초기 골드(`150`), 라운드 수입(`100+10*(R-1)`), 처치/공성 보너스, `soldierAttackIncome`, 일꾼 비용/포화/생산량, 페이즈 시간, 타임아웃 피해 계수(`0.12`) | `GameEngine.ts`, `verifyAll.ts`, `BuildDock.tsx` |
| `heroAssets.json` | 영웅 해금 마나 비용(`unlockManaCosts`), `unlockRequiresLab`, `priceEscalationPerOwned(0.15)`, `reviveCostRate(0.2)`, `dispatchIncomeRate(0.10)` | `GameEngine.ts` (해금/파견 훅) |
| `heroSkills.json` | 영웅 기본(`4s`)/궁극(`16s`) 쿨타임, `syncUltimatesAcrossHeroes(false)`, `cycleStartJitterSec(4)` 등 4단계 예정 설정 | 정적 로드만(전투 로직 미연결) |
| `map.json` | `castleScale(3.2)`, `baseCastle`, `approachLength(19.6)`, `islandMargin(3.5)`, 차선 수(`4`), `courtyardSlots` 8좌표, 카메라/유닛 기준치 | `mapDerived.ts`, `geometry.ts`, `DioramaScene.ts` |
| `research.json` | 6트랙(`troop`/`tower`/`castle`/`economy` 활성, `hero`/`mobility` 비활성) 각 Lv1~3 비용·필요 연구소 레벨·효과 | `GameEngine.ts`, `BotController.ts`, `verifyAll.ts` |
| `units.json` | `basicUnits.infantry` / `npcInfantry` 실전 스탯, 미사용/예정 유닛(`archer`, `vanguard`, `summons`, `heroes` 7종 스탯 초안) | `GameEngine.ts`, `combatMetrics.ts`, `BuildDock.tsx` |
| `waves.json` | NPC 웨이브 시계방향 순환(`N→E→S→W`), 선형/가속 병력 수(`7 + (R-1) + accel`) 및 라운드 스탯 스케일(`2.5%` + 가속 `0.6%`) | `GameEngine.ts` |

---

## 6. 파생값 계산 위치 (`map.json` ↔ 파생 모듈)

- **`src/sim/mapDerived.ts` (`computeDerivedMapForScale`)**:
  - `baseCastle` 값에 `castleScale = 3.2` 적용 → `wallDistance = 18.88`, `spawnDistance = 18.88 + 19.6 = 38.48`, `islandRadius = 38.48 + 3.5 = 41.98`, `centerOffsetFromOrigin = 41.98 + 5.0 = 46.98`, `courtyardSize = 30.72`, `wallWidth = 23.68`, `gateWidth = 7.04`, `towerSlotDistance = 16.32`.
  - `computeLaneOffsets(3.2, 4)` → `laneOffsets = [-9.6, -3.2, 3.2, 9.6]`, `laneSpacing = 6.4`.
  - `unitWalkSpeeds` = `approachLength / (approachTimeSec * approachTimeMultipliers[role])` (예: `soldier = 19.6 / 8.0 = 2.45 m/s`).
  - `PERIMETER_TOWER_COORDS`: `DERIVED_MAP.wallDistance(18.88)` 기준 모서리 4곳 + 성문 중앙 4곳 좌표.
  - `COURTYARD_SLOT_COORDS`: `map.json`의 `courtyardSlots` 8좌표를 그대로 읽음(`castleScale` 비례 계산 아님).
- **`src/sim/pathSampler.ts`**:
  - `ARC_TABLES`: 방향별 Catmull-Rom 중심선 200분할 호장 테이블.
  - `getCurveLengthToWallContact(dir, wallContactOffsetM)`: 곡선 경로상 성벽 접촉 거리 계산.
  - `getCentralTowerDerivedRange()`: 4면 × 4열 성벽 접촉점의 좌우 흔들림(`±0.4m`) 포함 최대 반경(`maxSwayContactDistM = 21.77m`) + `rangeMarginBeyondWallContactM(1.5m)` = **`23.27m`** 자동 산출.
- **`src/sim/supportPath.ts`**:
  - `buildCourtyardSupportPath`로 안마당 십자길 경로 길이를 구하고, `approachTimeSec * adjacentTimeFactor(1.1) / oppositeTimeFactor(1.5)`로 지원 이동 속도를 역산.

---

## 7. 핵심 타입/상태 구조 (`src/sim/types.ts`)

- **`SimState`**: `round`, `phase` (`BUILD`/`COMBAT`/`SETTLEMENT`/`GAME_OVER`), `phaseTimeRemaining`, `phaseDuration`, `timeOfDay` (`DAY`/`NIGHT`), `winner`, `clearReason`, `players: Record<'blue' | 'red', PlayerState>`, `nextNpcWave: NpcWavePreview`.
- **`PlayerState`**:
  - 성/방어: `innerHp`, `innerMaxHp`, `walls: Record<Direction, WallState>` (`hp`, `maxHp`, `breached`, `towersDisabled`), `lastRoundEndWallHp`, `towerSlots` (8슬롯), `courtyardSlots` (8슬롯).
  - 경제/연구/영웅 자리: `gold`, `mana`, `workers`, `researchLevels`, `researchMultipliers`, `unlockedHeroes`, `unitAssets: UnitAsset[]`(4단계용 구조만 선반영), `buildTracking`.
  - 전투: `units: CombatUnitState[]`, `centralTowerCooldownSec`, `towerCooldowns`, `recentDeaths`, `towerShotEvents`, `lastSettlement: RoundSettlementSummary | null`.
- **`PublicPlayerView` (`GameEngine.ts`)**: `BUILD` 중 상대의 배럭스 세부 명령(`order`), 방어/공격 병력 수를 숨기고(`hiddenDuringBuild = true`), 타워/안마당 건물 종류·레벨·일꾼 수·연구소 레벨·연구 현황은 항상 공개.

---

## 8. 봇 구조 (`src/sim/BotController.ts`)

- **아키타입 6종**: `balanced`, `turtle`, `rush`, `tower_rush`, `econ_boom`, `econ_safe`.
- **실행 흐름 (`runBotBuildTurn`)**:
  1. `mix32` 기반 결정적 시드 RNG 초기화 및 `getVisiblePlayerView`로 상대 직전 라운드 말 성벽 HP 조회.
  2. 아키타입별 일꾼 고용·연구소 건설/Lv2 업그레이드 타이밍 수행(`econ_boom`/`econ_safe`는 전용 초반 오프닝 분기 사용).
  3. 보유 마나로 `researchTrackPriority` 순서대로 연구 구매(`buyResearch`).
  4. 골드로 타워(`maxTowers`) 및 배럭스 건설/최저 레벨 업그레이드.
  5. 보유 배럭스 생산량 내림차순 정렬 후 `attackBarracksRatio` / `burstAttackBarracksRatio`(`burstCadenceRounds`)에 따라 `ATTACK`(상대 최저 성벽 우선, `left`/`right`/`all` 열 랜덤) 또는 `DEFEND`(NPC 방향 우선) 명령 배정.

---

## 9. 검증 스크립트 목록 및 실행법

| 명령 / 스크립트 | 용도 | 비고 |
|---|---|---|
| `npm run lint` | 전체 TypeScript 타입 검사 (`tsc --noEmit`) | 수정 후 필수 실행 |
| `npm run build` | Vite 프로덕션 번들 빌드 (`vite build`) | UI/렌더/심 번들링 검증 |
| `npm run verify:all` | `lint` + `build` + `src/sim/verifyAll.ts` 통합 실행 | 불변식 3종 + NPC 단독 7종(20시드) + 10개 매치업(100판) + 회수 기간 + `golden_results.json` 검증/저장 |
| `npx tsx src/sim/headlessVerify.ts` | 세부 헤드리스 검증 및 스윕 실행 | 주요 플래그: `--matchups=BB,BT,...`, `--games=N`, `--soloSeeds=N`, `--no-solo`, `--no-verify`, `--sweep` (공격 비율), `--sweepResearch` (연구 트랙 우선순위), `--manaCurve` |
