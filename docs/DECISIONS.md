# 결정 로그 (DECISIONS)

> 본 문서는 코드·설정 파일 및 `/docs/retest_list.md`에서 직접 확인 가능한 결정만 기록한다. 이전 대화 이력이 소실되어 근거를 확인할 수 없는 세부 이유·폐기 대안·정확한 결정 시점은 **`불명`**으로 표기한다.

| 결정 | 이유 | 폐기된 대안 | 시점 |
|---|---|---|---|
| 다방향 용병 `(b) 한 방향 몰기` 현상은 현상 보고로 확정하고 배치/지원 규칙을 수정하지 않음 | 범위 공격(AOE) 영웅이 아직 도입되지 않아 광역 피격 리스크가 반영되지 않았기 때문 (`docs/retest_list.md`) | 지원 이동 규칙 또는 배치 규칙 즉시 수정 | 3-A′ |
| 전투 최대 시간 `60초`(`maxBattleSec: 60`), 기본 접근 시간 `8.0초` 적용 | 불명 (구체적 비교/논의 이력 소실; `retest_list.md`에 `7초`와 추후 비교 대상으로 기록됨) | `90초` 전투 제한 (이전 단계), `7.0초` 접근 시간 (보류/추적 중) | 3-A′ |
| 공격 병사 수입 모드를 `next_round`(기당 3G, 상한 50G)로 적용 | 불명 (`GameEngine.ts` 및 `economy.json`에 `cumulative`/`none` 분기가 테스트 호환용으로 잔존) | `cumulative` (영구 수입 누적), `none` | 3-A′ (정확한 확정 경위는 불명) |
| 영웅 스킬 기본 `4초` / 궁극 `16초`, `syncUltimatesAcrossHeroes: false`, `cycleStartJitterSec: 4` 설정 | 영웅별 스킬·궁극 타이밍이 동시에 겹치지 않도록 시드 기반 0~4초 분산 적용 (`heroSkills.json`, `retest_list.md`) | 전 영웅 궁극 동기화 (`syncUltimatesAcrossHeroes: true`) | 3-A″ |
| 일꾼·마나석광산·연구소(최대 Lv2, 활성 4트랙 + 비활성 2트랙) 도입, 일꾼 `goldPerRound` 제거 및 5기째부터 50% 포화 | 마나(1≈10G 기준) 회수 3~5R 구조와 후반 연구/영웅 해금 자원 분배 구축 (`economy.json`, `research.json`) | 3-A′ 임시 `workers` 설정 (`goldPerRound 10 / manaPerRound 5 / maxCount 12`) | 3-A″ |
| 중앙 기본타워 사거리를 `map.json` 성벽 접촉점 좌우 흔들림 최댓값(`21.77m`) + `1.5m` = `23.27m` 파생값으로 교정 | 기존 `wallDistance + 2.0 = 20.88m` 사거리가 외곽 레인 성벽 접촉점(`21.14~22.16m`)을 타격하지 못해 60초 타임아웃(`34.9~53.1%`)을 유발했음 (`retest_list.md`, `pathSampler.ts`) | 고정 `wallDistance + 2.0 (20.88m)` | 3-A‴ |
| 마무리(`mopUp`) 조기 종료 규칙 도입 (`>=25s`, `<=3기` 또는 `<=10% HP`, `8s` 무피해) | 극소수 잔여 적의 교착으로 60초까지 전투가 늘어지는 현상 해소; `Math.max(DPS×남은시간, 타임아웃 피해)`로 정산 (`combat.json`, `GameEngine.ts`) | 60초 만료까지 무조건 대기 | 3-A‴ |
| 경제 연구 Lv1~3 골드 효과를 `+10 / +14 / +15`로 조정 | 회수 기간을 4~6R 수준으로 정규화하고 연구 트랙 간 균형(`<=60%` 승률) 확보 (`research.json`, `retest_list.md`) | 구 설정 `+40 / +60 / +60` (상세 수치 변경 전 경위 일부 불명) | 3-A‴ |
| `rush vs econ_safe` `100%/0%` 미달 항목을 즉시 수치 상향으로 해결하지 않고 4단계(영웅 합류) 이후로 보류 | 궁수탑/성벽 상향 시 `balanced vs rush`의 `rush` 승률이 `0%`로 떨어져 기준(`5~35%`)과 상충함 (`retest_list.md`) | 궁수탑·성벽 즉시 버프 | 3-A‴ |
| 지원 이동 경로를 성 안마당 십자길(`courtyard`, 6.6m 십자길 + 내성 여유 `5.2m`)로 채택 | `supportPath.ts` 및 `combatMetrics.ts` 주석 기준 1.9단계 확정 경로 | 성벽 바깥 우회 (`outerWall`, `combatMetrics.ts` 비교표에만 잔존) | 1.9 (상세 논의 불명) |
| `art.json` 밤 지면 색상을 `#6A82B8` 계열 밝은 톤으로 구성 및 조명 강도(`3.4`) 설정 | 불명 | 불명 | 불명 |
| `buildings.json`에 `cannon`/`arcane` 타워 및 `units.json`에 `archer`/`vanguard`·영웅 스탯 초안 존치 | 불명 (향후 단계 또는 도감/참조용 잔존 추정, 확정 사유 확인 불가) | 불명 | 불명 |
| `pathSampler.ts` 상수 캐싱 및 `GameEngine.ts` `stepIslandCombat` AABB 사전 필터 적용 | 게임 규칙·수치·결과를 1비트도 바꾸지 않고 `npm run verify:all` 실행 시간을 360초 이내(~220초)로 단축하기 위한 순수 성능 최적화 | 캐시 미적용 상태(~16분 소요로 360s 타임아웃 발생) | 인수인계 준비 A |
