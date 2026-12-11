import { ChildProcess, fork } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BotArchetypeId } from './BotController';
import { GAME_CONFIG } from './configLoader';
import {
  MatchupSummary,
  SoloNpcSummary,
  runBotMatchup,
  runSoloNpcBot,
  verifyCentralTowerCoverage,
  verifyEconomyRules,
  verifyWallLayout,
} from './headlessVerify';

type MatchupKey = 'BB' | 'BT' | 'BR' | 'TR' | 'TRB' | 'EB' | 'RE' | 'ES' | 'RES' | 'TT';

const MATCHUP_DEFS: Record<MatchupKey, [BotArchetypeId, BotArchetypeId]> = {
  BB: ['balanced', 'balanced'],
  BT: ['balanced', 'turtle'],
  BR: ['balanced', 'rush'],
  TR: ['turtle', 'rush'],
  TRB: ['tower_rush', 'balanced'],
  EB: ['econ_boom', 'balanced'],
  RE: ['rush', 'econ_boom'],
  ES: ['econ_safe', 'balanced'],
  RES: ['rush', 'econ_safe'],
  TT: ['turtle', 'turtle'],
};

const CANONICAL_SOLO_ORDER: readonly (BotArchetypeId | 'none')[] = [
  'none',
  'rush',
  'balanced',
  'turtle',
  'tower_rush',
  'econ_boom',
  'econ_safe',
];

const CANONICAL_MATCHUP_ORDER: readonly MatchupKey[] = [
  'BB',
  'BT',
  'BR',
  'TR',
  'TRB',
  'EB',
  'RE',
  'ES',
  'RES',
  'TT',
];

// Schedule heaviest tasks first (LPT) so 2 CPU workers finish evenly.
const LPT_TASK_QUEUE: WorkerTask[] = [
  { kind: 'matchup', key: 'TT', games: 100 },
  { kind: 'matchup', key: 'ES', games: 100 },
  { kind: 'matchup', key: 'BT', games: 100 },
  { kind: 'matchup', key: 'EB', games: 100 },
  { kind: 'matchup', key: 'BB', games: 100 },
  { kind: 'matchup', key: 'TRB', games: 100 },
  { kind: 'matchup', key: 'BR', games: 100 },
  { kind: 'matchup', key: 'TR', games: 100 },
  { kind: 'matchup', key: 'RE', games: 100 },
  { kind: 'matchup', key: 'RES', games: 100 },
  { kind: 'solo', archetype: 'turtle', seeds: 20 },
  { kind: 'solo', archetype: 'econ_safe', seeds: 20 },
  { kind: 'solo', archetype: 'econ_boom', seeds: 20 },
  { kind: 'solo', archetype: 'balanced', seeds: 20 },
  { kind: 'solo', archetype: 'tower_rush', seeds: 20 },
  { kind: 'solo', archetype: 'rush', seeds: 20 },
  { kind: 'solo', archetype: 'none', seeds: 20 },
];

type WorkerTask =
  | { kind: 'matchup'; key: MatchupKey; games: number }
  | { kind: 'solo'; archetype: BotArchetypeId | 'none'; seeds: number };

type WorkerResponse =
  | { kind: 'matchup'; key: MatchupKey; result: MatchupSummary }
  | { kind: 'solo'; archetype: BotArchetypeId | 'none'; result: SoloNpcSummary };

function round2(v: number): number {
  return Number(v.toFixed(2));
}

function computeWorkerPaybackTable() {
  const cfg = GAME_CONFIG.economy.workers;
  const rows: {
    workerIndex: number;
    hireCostGold: number;
    efficiencyRate: number;
    manaPerRound: number;
    goldValuePerRound: number;
    paybackRounds: number;
  }[] = [];

  for (let i = 1; i <= cfg.maxCount; i++) {
    const hireCostGold = cfg.hireCostBase + cfg.hireCostStep * (i - 1);
    const efficiencyRate = i <= cfg.fullEfficiencyLimit ? 1.0 : cfg.saturatedEfficiencyRate;
    const manaPerRound = round2(cfg.baseManaPerWorker * efficiencyRate);
    const goldValuePerRound = round2(manaPerRound * cfg.manaPerGoldValue);
    const paybackRounds = round2(hireCostGold / goldValuePerRound);
    rows.push({
      workerIndex: i,
      hireCostGold,
      efficiencyRate,
      manaPerRound,
      goldValuePerRound,
      paybackRounds,
    });
  }

  const fullRows = rows.slice(0, cfg.fullEfficiencyLimit);
  const satRows = rows.slice(cfg.fullEfficiencyLimit);
  return {
    manaPerGoldValue: cfg.manaPerGoldValue,
    baseManaPerWorker: cfg.baseManaPerWorker,
    fullEfficiencyLimit: cfg.fullEfficiencyLimit,
    saturatedEfficiencyRate: cfg.saturatedEfficiencyRate,
    avgFullEfficiencyPaybackRounds: round2(
      fullRows.reduce((s, r) => s + r.paybackRounds, 0) / Math.max(1, fullRows.length)
    ),
    avgSaturatedPaybackRounds: round2(
      satRows.reduce((s, r) => s + r.paybackRounds, 0) / Math.max(1, satRows.length)
    ),
    workers: rows,
  };
}

function effectiveWorkersCount(workers: number): number {
  const cfg = GAME_CONFIG.economy.workers;
  const full = Math.min(workers, cfg.fullEfficiencyLimit);
  const sat = Math.max(0, workers - cfg.fullEfficiencyLimit);
  return full + sat * cfg.saturatedEfficiencyRate;
}

function computeEconomyResearchPaybackTable() {
  const wCfg = GAME_CONFIG.economy.workers;
  const econTrack = GAME_CONFIG.research.tracks.find((t) => t.id === 'economy');
  const levels = econTrack?.levels ?? [];
  const rows = levels.map((lvl) => {
    const eff = lvl.effects as { workerManaPct?: number; baseGoldPerRoundAdd?: number };
    const manaCost = lvl.manaCost;
    const goldEquivalentCost = round2(manaCost * wCfg.manaPerGoldValue);
    const baseGoldPerRoundAdd = eff.baseGoldPerRoundAdd ?? 0;
    const workerManaPct = eff.workerManaPct ?? 0;

    const gainAtWorkers = (count: number) => {
      const extraMana = effectiveWorkersCount(count) * wCfg.baseManaPerWorker * workerManaPct;
      return round2(baseGoldPerRoundAdd + extraMana * wCfg.manaPerGoldValue);
    };

    const g0 = gainAtWorkers(0);
    const g4 = gainAtWorkers(4);
    const g6 = gainAtWorkers(6);
    return {
      level: lvl.level,
      name: lvl.name,
      manaCost,
      goldEquivalentCost,
      baseGoldPerRoundAdd,
      workerManaPct,
      goldValuePerRoundAt0Workers: g0,
      goldValuePerRoundAt4Workers: g4,
      goldValuePerRoundAt6Workers: g6,
      paybackRoundsGoldOnly: g0 > 0 ? round2(goldEquivalentCost / g0) : null,
      paybackRoundsAt4Workers: g4 > 0 ? round2(goldEquivalentCost / g4) : null,
      paybackRoundsAt6Workers: g6 > 0 ? round2(goldEquivalentCost / g6) : null,
    };
  });

  return {
    manaPerGoldValue: wCfg.manaPerGoldValue,
    levels: rows,
  };
}

interface GoldenSummary {
  schemaVersion: number;
  mode: 'next_round';
  approachTimeSec: number;
  gamesPerMatchup: number;
  soloSeeds: number;
  structuralAndRuleChecks: {
    wallLayout: { passed: boolean; totalChecks: number; maxDistError: number };
    centralTowerCoverage: {
      passed: boolean;
      totalPoints: number;
      maxCenterDistM: number;
      maxSwayDistM: number;
      derivedRangeM: number;
      marginM: number;
    };
    economyRules: { passed: boolean; failures: string[] };
  };
  tolerances: {
    deterministicExactMatch: {
      winPctDeltaPctPoints: number;
      avgEndRoundDelta: number;
      timeoutPctDeltaPctPoints: number;
      mopUpPctDeltaPctPoints: number;
      soloAvgSurvivedRoundsDelta: number;
      workerPaybackRoundsDelta: number;
      researchPaybackRoundsDelta: number;
      avgResearchesEndDelta: number;
    };
    futureRebalanceReferenceBounds: {
      winPctDeltaPctPoints: number;
      avgEndRoundDelta: number;
      timeoutPctMaxPct: number;
      mopUpPctMaxPct: number;
      soloAvgSurvivedRoundsDelta: number;
      avgResearchesEndDelta: number;
    };
  };
  workerPayback: ReturnType<typeof computeWorkerPaybackTable>;
  economyResearchPayback: ReturnType<typeof computeEconomyResearchPaybackTable>;
  soloNpc: {
    archetype: BotArchetypeId | 'none';
    label: string;
    seeds: number;
    avgFinalRound: number;
    avgSurvivedRounds: number;
    minRound: number;
    maxRound: number;
    avgInnerHpEnd: number;
  }[];
  botMatchups: {
    key: MatchupKey;
    matchup: string;
    games: number;
    blueWinPct: number;
    redWinPct: number;
    drawPct: number;
    avgEndRound: number;
    medianEndRound: number;
    p90EndRound: number;
    maxRoundCapHitPct: number;
    timeoutPct: number;
    mopUpPct: number;
    avgCombatDurationSec: number;
    blueAvgResearchesEnd: number;
    redAvgResearchesEnd: number;
    blueAvgWorkersEnd: number;
    redAvgWorkersEnd: number;
    blueAvgAttackBarracksPct: number;
    redAvgAttackBarracksPct: number;
  }[];
}

function runWorkerPool(tasks: WorkerTask[]): Promise<WorkerResponse[]> {
  const scriptPath = fileURLToPath(import.meta.url);
  const cpuCount = Math.max(1, os.cpus().length);
  const workerCount = Math.min(tasks.length, cpuCount);

  return new Promise((resolve, reject) => {
    const queue = [...tasks];
    const results: WorkerResponse[] = [];
    const workers: ChildProcess[] = [];
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      for (const w of workers) {
        w.kill();
      }
      reject(err);
    };

    const assignNext = (w: ChildProcess) => {
      const nextTask = queue.shift();
      if (!nextTask) {
        w.send({ type: 'shutdown' });
        return;
      }
      w.send({ type: 'task', task: nextTask });
    };

    let activeWorkers = workerCount;
    for (let i = 0; i < workerCount; i++) {
      const child = fork(scriptPath, ['--worker'], {
        stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
      });
      workers.push(child);

      child.on('message', (msg: { type: string; response?: WorkerResponse; error?: string }) => {
        if (msg.type === 'error') {
          fail(new Error(msg.error ?? 'Worker error'));
          return;
        }
        if (msg.type === 'done' && msg.response) {
          results.push(msg.response);
          assignNext(child);
        }
      });

      child.on('error', (err) => fail(err));
      child.on('exit', (code) => {
        if (settled) return;
        if (code !== 0 && code !== null) {
          fail(new Error(`Worker exited with code ${code}`));
          return;
        }
        activeWorkers -= 1;
        if (activeWorkers === 0) {
          settled = true;
          resolve(results);
        }
      });

      assignNext(child);
    }
  });
}

function compareAgainstGolden(current: GoldenSummary, golden: GoldenSummary): string[] {
  const diffs: string[] = [];
  const tol = golden.tolerances?.deterministicExactMatch ?? {
    winPctDeltaPctPoints: 0,
    avgEndRoundDelta: 0,
    timeoutPctDeltaPctPoints: 0,
    mopUpPctDeltaPctPoints: 0,
    soloAvgSurvivedRoundsDelta: 0,
    workerPaybackRoundsDelta: 0,
    researchPaybackRoundsDelta: 0,
    avgResearchesEndDelta: 0,
  };

  const chk = (label: string, a: number, b: number, maxDelta: number) => {
    if (Math.abs(a - b) > maxDelta + 1e-9) {
      diffs.push(`${label}: got=${a}, golden=${b}, maxDelta=${maxDelta}`);
    }
  };

  for (const s of current.soloNpc) {
    const gs = golden.soloNpc.find((x) => x.archetype === s.archetype);
    if (!gs) {
      diffs.push(`soloNpc missing in golden: ${s.archetype}`);
      continue;
    }
    chk(`solo.${s.archetype}.avgSurvivedRounds`, s.avgSurvivedRounds, gs.avgSurvivedRounds, tol.soloAvgSurvivedRoundsDelta);
    chk(`solo.${s.archetype}.avgFinalRound`, s.avgFinalRound, gs.avgFinalRound, tol.soloAvgSurvivedRoundsDelta);
  }

  for (const m of current.botMatchups) {
    const gm = golden.botMatchups.find((x) => x.key === m.key);
    if (!gm) {
      diffs.push(`botMatchup missing in golden: ${m.key}`);
      continue;
    }
    chk(`matchup.${m.key}.blueWinPct`, m.blueWinPct, gm.blueWinPct, tol.winPctDeltaPctPoints);
    chk(`matchup.${m.key}.redWinPct`, m.redWinPct, gm.redWinPct, tol.winPctDeltaPctPoints);
    chk(`matchup.${m.key}.drawPct`, m.drawPct, gm.drawPct, tol.winPctDeltaPctPoints);
    chk(`matchup.${m.key}.avgEndRound`, m.avgEndRound, gm.avgEndRound, tol.avgEndRoundDelta);
    chk(`matchup.${m.key}.timeoutPct`, m.timeoutPct, gm.timeoutPct, tol.timeoutPctDeltaPctPoints);
    chk(`matchup.${m.key}.mopUpPct`, m.mopUpPct, gm.mopUpPct, tol.mopUpPctDeltaPctPoints);
    chk(`matchup.${m.key}.blueAvgResearchesEnd`, m.blueAvgResearchesEnd, gm.blueAvgResearchesEnd, tol.avgResearchesEndDelta);
    chk(`matchup.${m.key}.redAvgResearchesEnd`, m.redAvgResearchesEnd, gm.redAvgResearchesEnd, tol.avgResearchesEndDelta);
  }

  for (const w of current.workerPayback.workers) {
    const gw = golden.workerPayback.workers.find((x) => x.workerIndex === w.workerIndex);
    if (!gw) {
      diffs.push(`worker missing in golden: ${w.workerIndex}`);
      continue;
    }
    chk(`worker.${w.workerIndex}.paybackRounds`, w.paybackRounds, gw.paybackRounds, tol.workerPaybackRoundsDelta);
  }

  for (const l of current.economyResearchPayback.levels) {
    const gl = golden.economyResearchPayback.levels.find((x) => x.level === l.level);
    if (!gl) {
      diffs.push(`research level missing in golden: ${l.level}`);
      continue;
    }
    if (l.paybackRoundsGoldOnly !== null && gl.paybackRoundsGoldOnly !== null) {
      chk(`research.lv${l.level}.paybackGoldOnly`, l.paybackRoundsGoldOnly, gl.paybackRoundsGoldOnly, tol.researchPaybackRoundsDelta);
    }
    if (l.paybackRoundsAt6Workers !== null && gl.paybackRoundsAt6Workers !== null) {
      chk(`research.lv${l.level}.paybackAt6Workers`, l.paybackRoundsAt6Workers, gl.paybackRoundsAt6Workers, tol.researchPaybackRoundsDelta);
    }
  }

  return diffs;
}

if (process.argv.includes('--worker')) {
  process.on('message', (msg: { type: string; task?: WorkerTask }) => {
    try {
      if (msg.type === 'shutdown') {
        process.exit(0);
      }
      if (msg.type === 'task' && msg.task) {
        const task = msg.task;
        if (task.kind === 'matchup') {
          const [blueType, redType] = MATCHUP_DEFS[task.key];
          const result = runBotMatchup(blueType, redType, task.games, {
            soldierAttackIncomeMode: 'next_round',
            approachTimeSecOverride: GAME_CONFIG.combat.approachTimeSec,
          });
          process.send?.({
            type: 'done',
            response: { kind: 'matchup', key: task.key, result } satisfies WorkerResponse,
          });
        } else if (task.kind === 'solo') {
          const result = runSoloNpcBot(task.archetype, task.seeds, {
            soldierAttackIncomeMode: 'next_round',
            approachTimeSecOverride: GAME_CONFIG.combat.approachTimeSec,
          });
          process.send?.({
            type: 'done',
            response: { kind: 'solo', archetype: task.archetype, result } satisfies WorkerResponse,
          });
        }
      }
    } catch (err) {
      process.send?.({
        type: 'error',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
} else {
  const main = async () => {
    const wallLayout = verifyWallLayout();
    if (!wallLayout.passed) {
      console.error('WALL LAYOUT FAILED:', wallLayout.failures);
      process.exit(1);
    }

    const centralTowerCoverage = verifyCentralTowerCoverage();
    if (!centralTowerCoverage.passed) {
      console.error('CENTRAL TOWER COVERAGE FAILED:', centralTowerCoverage.failures);
      process.exit(1);
    }

    const economyRules = verifyEconomyRules();
    if (!economyRules.passed) {
      console.error('ECONOMY RULES FAILED:', economyRules.failures);
      process.exit(1);
    }

    const rawResponses = await runWorkerPool(LPT_TASK_QUEUE);

    const soloMap = new Map<BotArchetypeId | 'none', SoloNpcSummary>();
    const matchupMap = new Map<MatchupKey, MatchupSummary>();
    for (const r of rawResponses) {
      if (r.kind === 'solo') soloMap.set(r.archetype, r.result);
      else matchupMap.set(r.key, r.result);
    }

    const summary: GoldenSummary = {
      schemaVersion: 1,
      mode: 'next_round',
      approachTimeSec: GAME_CONFIG.combat.approachTimeSec,
      gamesPerMatchup: 100,
      soloSeeds: 20,
      structuralAndRuleChecks: {
        wallLayout: {
          passed: wallLayout.passed,
          totalChecks: wallLayout.totalChecks,
          maxDistError: Number(wallLayout.maxDistError.toFixed(4)),
        },
        centralTowerCoverage: {
          passed: centralTowerCoverage.passed,
          totalPoints: centralTowerCoverage.totalPoints,
          maxCenterDistM: centralTowerCoverage.maxCenterDistM,
          maxSwayDistM: centralTowerCoverage.maxSwayDistM,
          derivedRangeM: centralTowerCoverage.derivedRangeM,
          marginM: centralTowerCoverage.marginM,
        },
        economyRules: {
          passed: economyRules.passed,
          failures: economyRules.failures,
        },
      },
      tolerances: {
        deterministicExactMatch: {
          winPctDeltaPctPoints: 0,
          avgEndRoundDelta: 0,
          timeoutPctDeltaPctPoints: 0,
          mopUpPctDeltaPctPoints: 0,
          soloAvgSurvivedRoundsDelta: 0,
          workerPaybackRoundsDelta: 0,
          researchPaybackRoundsDelta: 0,
          avgResearchesEndDelta: 0,
        },
        futureRebalanceReferenceBounds: {
          winPctDeltaPctPoints: 3.0,
          avgEndRoundDelta: 0.5,
          timeoutPctMaxPct: 1.0,
          mopUpPctMaxPct: 2.0,
          soloAvgSurvivedRoundsDelta: 0.5,
          avgResearchesEndDelta: 0.5,
        },
      },
      workerPayback: computeWorkerPaybackTable(),
      economyResearchPayback: computeEconomyResearchPaybackTable(),
      soloNpc: CANONICAL_SOLO_ORDER.map((arch) => {
        const s = soloMap.get(arch)!;
        return {
          archetype: s.archetype,
          label: s.label,
          seeds: 20,
          avgFinalRound: s.avgFinalRound,
          avgSurvivedRounds: s.avgSurvivedRounds,
          minRound: s.minRound,
          maxRound: s.maxRound,
          avgInnerHpEnd: s.avgInnerHpEnd,
        };
      }),
      botMatchups: CANONICAL_MATCHUP_ORDER.map((key) => {
        const m = matchupMap.get(key)!;
        return {
          key,
          matchup: m.matchup,
          games: m.games,
          blueWinPct: m.blueWinPct,
          redWinPct: m.redWinPct,
          drawPct: m.drawPct,
          avgEndRound: m.avgEndRound,
          medianEndRound: m.medianEndRound,
          p90EndRound: m.p90EndRound,
          maxRoundCapHitPct: m.maxRoundCapHitPct,
          timeoutPct: m.timeoutPct,
          mopUpPct: m.mopUpPct,
          avgCombatDurationSec: m.avgCombatDurationSec,
          blueAvgResearchesEnd: m.blueAvgResearchesEnd,
          redAvgResearchesEnd: m.redAvgResearchesEnd,
          blueAvgWorkersEnd: m.blueAvgWorkersEnd,
          redAvgWorkersEnd: m.redAvgWorkersEnd,
          blueAvgAttackBarracksPct: m.blueAvgAttackBarracksPct,
          redAvgAttackBarracksPct: m.redAvgAttackBarracksPct,
        };
      }),
    };

    const goldenPath = path.resolve(process.cwd(), 'docs/golden_results.json');
    const writeOnly = process.argv.includes('--write-golden');

    if (!writeOnly && existsSync(goldenPath)) {
      const prevGolden = JSON.parse(readFileSync(goldenPath, 'utf8')) as GoldenSummary;
      const diffs = compareAgainstGolden(summary, prevGolden);
      if (diffs.length > 0) {
        console.error('GOLDEN REGRESSION CHECK FAILED:\n' + diffs.join('\n'));
        process.exit(1);
      }
    }

    mkdirSync(path.dirname(goldenPath), { recursive: true });
    const serialized = JSON.stringify(summary, null, 2) + '\n';
    writeFileSync(goldenPath, serialized, 'utf8');
    process.stdout.write(serialized);
  };

  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
