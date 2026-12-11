# 밸런스 현황 문서 (BALANCE STATE)

기준 시점: 3-A‴ 완료 (모든 수치는 `/config/*.json` 및 `/docs/golden_results.json` 실측 기준)

---

## 1. 현재 핵심 수치 표 (`/config/*.json` 원문 기준)

### 1.1 경제 (`config/economy.json`)
| 항목 | 설정 키 | 현재 값 |
|---|---|---|
| 초기 골드 / 마나 / 일꾼 | `initialGold` / `mana.initial` / `workers.initial` | `150G` / `0` / `0` |
| 라운드 기본 골드 | `baseRoundIncome` + `incomePerRoundScale * (R - 1)` | `100G + 10G * (R - 1)` |
| 처치 골드 | `npcKillGoldBase` / `enemySoldierKillGold` | `8G` (NPC) / `1G` (상대 병사) |
| 공성 보너스 | `siegeWallDamageGoldPerHp` / `siegeInnerDamageGoldPerHp` / `siegeBonusRoundCap` | 성벽 `0.15G/HP` · 내성 `0.30G/HP` · 상한 `150G` |
| 공격 병사 수입 | `soldierAttackIncome.mode` / `perSoldierNextRound` / `nextRoundCap` | `"next_round"` · 기당 `3.0G` · 상한 `50G` (`perSoldierCumulative: 0.55` 코드 잔존) |
| 일꾼 비용·생산 | `hireCostBase` + `hireCostStep * n` / `maxCount` / `baseManaPerWorker` | `40G + 10G * n` · 최대 `8기` · 기당 `1.35 마나/R` |
| 일꾼 광산 포화 | `fullEfficiencyLimit` / `saturatedEfficiencyRate` / `manaPerGoldValue` | `1~4기 100%` · `5~8기 50%` · `1마나 = 10G` 기준 |
| 페이즈 시간 | `buildDurationSec` / `combatMaxDurationSec` / `settlementDurationSec` | `35s` / `60s` / `4s` |
| 타임아웃 피해 계수 | `timeoutHpToCastleDamageRatio` | 잔여 적 총 HP × `0.12` |

### 1.2 건물·성·타워 (`config/buildings.json`)
| 항목 | 설정 값 |
|---|---|
| 내성 / 성벽 HP | 내성 `1000` · 성벽 4면 각 `590` |
| 중앙 기본타워 | 공격력 `11` · 공격 주기 `1.0s` · 파생 사거리 `23.27m` (최외곽 접촉 `21.77m + 여유 1.5m`) |
| 궁수탑 (`archer`, 실전 사용) | 비용 `100G` · 공격력 `19` · 공격 주기 `1.0s` · 사거리 `10.24m` (`laneSpacing 6.4 * 1.6`) · 업그레이드 `40+20*lv` (최대 Lv8) |
| 배럭스 (`barracks`) | 건설 `100G` · 최대 `4동` · 최대 `Lv8` · 업그레이드 비용 `[0, 65, 85, 110, 140, 175, 215, 260]` · 생산량 `[2, 3, 4, 5, 7, 8, 10, 12]` · 열 비율 `[0.6, 0.3, 0.1]` |
| 연구소 (`researchLab`) | 건설 `120G` · 최대 `1동` · 최대 `Lv2` (Lv2 업그레이드 `150G`) |
| 수리센터 (`repairCenter`, 5단계 예정) | 설정 존재: `baseCost: 90`, `healInnerHpPerRound: 45`, `maxCumulativeHealCap: 300`, `maxCount: 1` (라운드 수리 로직 미구현) |
| 철거 환급률 | `demolishRefundRate: 0.25` (이전 라운드 투자분 25%, 당일 액션 `cancel` 시 100%) |
| 안마당 건물 상한 | `barracks: 4`, `researchLab: 1`, `repairCenter: 1` (총 8슬롯) |

### 1.3 전투·유닛·웨이브 (`config/combat.json`, `config/units.json`, `config/waves.json`)
| 항목 | 설정 값 |
|---|---|
| 접근 시간 / 최대 전투 시간 | `approachTimeSec: 8.0s` (`soldier 1.0`, `hero 1.2`, `giant 1.5`, `assassin 0.7`, `ranged 1.2`) / `maxBattleSec: 60s` |
| 지원 이동 (`supportMove`) | 반응 지연 `1.5s`, 인접 `1.1x`, 반대 `1.5x`, 안마당 십자길(`courtyardKeepClearanceOffset: 5.2m`) |
| 마무리 조기 종료 (`mopUp`) | `enabled: true`, `minElapsedSec: 25s`, `maxRemainingEnemies: 3` 또는 `maxRemainingHpRatio: 0.1`, `noDamageWindowSec: 8s` |
| 방어 공식 (`damageFormula`) | `dmg * (100 / (100 + defense))`, 최소 `1` |
| 일반 검병 (`infantry`) | `HP 37`, `ATK 5.2`, `DEF 10`, `공격 주기 1.0s`, `사거리 1.4m` |
| NPC 침공병 (`npcInfantry`) | `HP 35`, `ATK 6.2`, `DEF 10`, `공격 주기 1.0s`, `사거리 1.4m` |
| NPC 웨이브 (`waves.json`) | 시계방향 1면(`N→E→S→W`), `7 + (R-1) + floor(max(0, R-13)^2 * 0.12)`기, 스탯 `+2.5%/R` + 가속 `+0.6%/R`, 아처 R5부터 `1`기(현재 게임엔진에서 `archerPerRound=0` 및 `vanguardStartRound=99`) |

### 1.4 연구·영웅 자리 (`config/research.json`, `config/heroAssets.json`, `config/heroSkills.json`)
| 트랙 | 상태 | Lv1 (연구소 Lv1) | Lv2 (연구소 Lv1) | Lv3 (연구소 Lv2) |
|---|---|---|---|---|
| `troop` (병력) | active | 6 마나 · HP +8% | 10 마나 · ATK +8% | 16 마나 · DEF +8 |
| `tower` (타워) | active | 7 마나 · 타워 ATK +10% | 11 마나 · 타워 공속 +10% | 18 마나 · 타워 ATK +10% |
| `castle` (성채) | active | 6 마나 · 성벽 HP +10% | 10 마나 · 매R 내성 수리 +25 | 16 마나 · 내성 최대 HP +100 |
| `economy` (경제) | active | 6 마나 · 일꾼 마나 +5%, 기본 골드 +10 | 7 마나 · 기본 골드 +14 | 11 마나 · 일꾼 마나 +10%, 기본 골드 +15 |
| `hero` / `mobility` | inactive | 4단계 활성화 예정 | 4단계 활성화 예정 | 4단계 활성화 예정 |

- 영웅 해금 마나(`heroAssets.json`): `swordsman 0`, `giant 0`, `mage 8`, `priest 8`, `assassin 8`, `warlock 10`, `shaman 10` (`unlockRequiresLab: true`).
- 영웅 스킬(`heroSkills.json`): 기본 `4s`, 궁극 `16s`, `syncUltimatesAcrossHeroes: false`, `cycleStartJitterSec: 4` (4단계 구현 예정).

---

## 2. 일꾼 및 경제 연구 회수 기간 (1 마나 = 10G 기준)

### 일꾼 회수 기간
- **1~4기(효율 100%, 기당 `1.35` 마나 = `13.5G`/R)**:
  - 1기(`40G`): `2.96R` / 2기(`50G`): `3.70R` / 3기(`60G`): `4.44R` / 4기(`70G`): `5.19R` → **평균 `4.07R`** (기준 `3~5R` 충족)
- **5~8기(광산 포화 효율 50%, 기당 `0.68` 마나 = `6.8G`/R 반올림 표시 기준)**:
  - 5기(`80G`): `11.76R` / 6기(`90G`): `13.24R` / 7기(`100G`): `14.71R` / 8기(`110G`): `16.18R` → **평균 `13.97R`**

### 경제 연구 회수 기간
| 레벨 | 마나 비용 (골드 환산) | 효과 | 순수 골드 회수 | 일꾼 4기 기준 | 일꾼 6기 기준 |
|---|---|---|---|---|---|
| Lv1 마나 정련 | `6` (`60G`) | 일꾼 마나 +5%, 기본 +10G | `6.00R` | `4.72R` | `4.48R` |
| Lv2 영지 세제 | `7` (`70G`) | 기본 +14G | `5.00R` | `5.00R` | `5.00R` |
| Lv3 광맥 심화 | `11` (`110G`) | 일꾼 마나 +10%, 기본 +15G | `7.33R` | `5.39R` | `5.06R` |

---

## 3. 최신 검증 결과 (`npm run verify:all`, 3-A‴ 기준)

### 3.1 구조·규칙 불변식
- `verifyWallLayout`: `256/256` 통과 (`maxDistError = 0.0005m`)
- `verifyCentralTowerCoverage`: `16/16` 통과 (최외곽 흔들림 접촉점 `21.77m` ≤ 파생 사거리 `23.27m`)
- `verifyEconomyRules`: 통과 (실패 0건)

### 3.2 NPC 단독 생존 라운드 (20시드, `next_round`, `approachTime=8s`)
| 아키타입 | 평균 종료R | 평균 생존R | 최소~최대R |
|---|---|---|---|
| `none` (무방어) | `5.00R` | `4.00R` | `5~5R` |
| `rush` | `5.00R` | `4.00R` | `5~5R` |
| `balanced` | `16.65R` | `15.65R` | `16~18R` |
| `turtle` | `20.55R` | `19.55R` | `20~21R` |
| `tower_rush` | `12.05R` | `11.05R` | `12~13R` |
| `econ_boom` | `16.70R` | `15.70R` | `16~19R` |
| `econ_safe` | `20.30R` | `19.30R` | `18~21R` |

### 3.3 봇 대전 매트릭스 (10개 매치업 × 100판, 교대 시드)
| 매치업 | 승률 (Blue / Red) | 평균 종료R | 중앙 / p90 | 타임아웃률 | `mopUp` 발동률 | 평균 전투 시간 | 평균 연구 수 (B / R) |
|---|---|---|---|---|---|---|---|
| `BB` (`balanced vs balanced`) | `50% / 50%` | `12.48` | `13 / 14` | `0.0%` | `0.0%` | `23.63s` | `3.64 / 3.64` |
| `BT` (`balanced vs turtle`) | `55% / 45%` | `16.34` | `16 / 17` | `0.0%` | `0.0%` | `22.12s` | `6.32 / 5.40` |
| `BR` (`balanced vs rush`) | `87% / 13%` | `4.90` | `5 / 5` | `0.0%` | `0.0%` | `40.80s` | `0.00 / 0.00` |
| `TR` (`turtle vs rush`) | `86% / 14%` | `4.86` | `5 / 5` | `0.0%` | `0.0%` | `40.76s` | `0.00 / 0.00` |
| `TRB` (`tower_rush vs balanced`) | `42% / 58%` | `10.40` | `10 / 11` | `0.0%` | `0.4%` | `24.04s` | `1.99 / 2.48` |
| `EB` (`econ_boom vs balanced`) | `46% / 54%` | `12.21` | `12 / 14` | `0.0%` | `0.1%` | `27.86s` | `7.46 / 3.47` |
| `RE` (`rush vs econ_boom`) | `100% / 0%` | `3.25` | `3 / 4` | `0.0%` | `0.0%` | `40.95s` | `0.00 / 0.25` |
| `ES` (`econ_safe vs balanced`) | `52% / 48%` | `15.33` | `15 / 17` | `0.0%` | `0.1%` | `25.71s` | `8.94 / 5.43` |
| `RES` (`rush vs econ_safe`) | `100% / 0%` | `2.96` | `3 / 3` | `0.5%` | `0.0%` | `42.84s` | `0.00 / 0.04` |
| `TT` (`turtle vs turtle`) | `50% / 50%` | `19.94` | `20 / 20` | `0.0%` | `0.0%` | `19.77s` | `7.00 / 7.00` |

### 3.4 보조 스윕 (`docs/retest_list.md` 기록 기준)
- **연구 트랙 우선순위 스윕 (`vs balanced`, 각 100판)**: `tower` `46%/54%`, `troop` `40%/59%(무 1%)`, `castle` `39%/61%`, `economy` `29%/71%` → 전 트랙 승률 `60%` 이하(단일 트랙 독주 없음).
- **공격 비율 스윕 (`vs balanced`, 3-A″ 기준 각 100판)**: `0.0=39%`, `0.2=62%`, `0.4=48%`, `0.6=45%`, `0.8=35%`, `1.0=24%`.

---

## 4. 통과 기준 및 현재 상태

| 항목 | 기준 | 현재 실측 | 판정 |
|---|---|---|---|
| 무방어 (`none`) 종료 | `4~6R` | `5.00R` (생존 `4.00R`) | 충족 |
| `balanced` / `turtle` NPC 단독 | 생존 가능 및 구분 | `16.65R` / `20.55R` | 충족 |
| `balanced vs balanced` | `45~55%` | `50% / 50%` | 충족 |
| `balanced vs turtle` (`turtle`) | `20~45%` | `turtle 45%` | 충족 (경계값) |
| `balanced vs rush` (`rush`) | `5~35%` | `rush 13%` | 충족 |
| `turtle vs rush` (`turtle`) | `≥ 55%` | `turtle 86%` | 충족 |
| `tower_rush vs balanced` (`TR`) | `≤ 55%` | `42%` | 충족 |
| `econ_boom vs balanced` (`EB`) | `35~55%` | `46%` | 충족 |
| `econ_safe vs balanced` (`ES`) | (3-A‴ 추가) | `52%` | 확인됨 |
| `rush vs econ_safe` (`econ_safe` 방어) | 러시 저항 검증 | `0%` (R3 붕괴) | **미달 (4단계 영웅 합류 후 재검토)** |
| 일꾼 1~4기 회수 기간 | `3~5R` | 평균 `4.07R` (`2.96~5.19R`) | 충족 |
| 중후반 봇 평균 연구 수 | `8~12개` (참고) | `econ_safe 8.94`, `econ_boom 7.46`, `turtle 7.00` (R15 `econ_boom 9.0`) | 조건부 충족 |
| 60초 타임아웃 비율 | 해소 목표 | `0.0% ~ 0.5%` | 충족 |

---

## 5. 허용 / 금지 노브

- **허용 노브 (코드·문서상 확인된 조정 대상)**:
  - `economy.json`의 일꾼/수입/보너스 수치, `buildings.json`의 건설·업그레이드 비용 및 생산량, `research.json`의 트랙별 마나 비용·효과, `waves.json`의 중후반 NPC 압박 계수, `combat.json`의 `approachTimeSec` (`8s` vs `7s` 비교 항목).
  - 중앙 기본타워 사거리는 `map.json` 성벽 접촉점 파생(`getCentralTowerDerivedRange`, 여유 `+1.5m`)으로 자동 계산되도록 유지.
- **금지 노브 (문서상 명시적 금지)**:
  - 다방향 용병/지원 배치 관련 규칙 조정 금지 (`docs/retest_list.md`: 한 방향 몰기 현상은 현상 보고로 확정, 범위 공격 영웅 도입 후 재측정).
  - 중앙타워 사거리 이외의 임의 사거리 계수 추가 금지 (`rangeLaneMultiplier` 체계 유지; 세부 전체 금지 노브 목록은 대화 이력 부재로 **불명** 포함).
