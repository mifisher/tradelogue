// ── Trade grading eval ───────────────────────────────────────────────────────
// Three checks on the AI trade grader (src/lib/ai/trade-grading.ts):
//   1. Golden cases     hand-labeled transcripts must land on an allowed letter
//   2. Invariance       same trade, win vs loss ending, must get the same letter
//   3. Real trades      grade n of YOUR hand-graded trades; compare to your grade,
//                       check the spread (no collapse onto one letter) and the
//                       winner-vs-loser gap (outcome bias)
// No LLM judge: grades are letters, so they're checked against labels directly.
//
// Usage:
//   npm run eval:grading              # all three, 20 real trades
//   npm run eval:grading -- 40        # 40 real trades
//   npm run eval:grading -- --golden  # skip real trades
//   npm run eval:grading -- --runs=5  # repeat golden/invariance cases (default 3)
//   OPENROUTER_GRADE_MODEL=<model> npm run eval:grading   # try another model
//
// Results go to eval-results/grading-eval-<timestamp>.json. Compare runs on
// the same n: the real-trade sample is deterministic.

import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'fs';
import path from 'path';
import { and, asc, eq, isNotNull, isNull } from 'drizzle-orm';
import { db } from '../src/db';
import { setups, tradeAnnotations, trades } from '../src/db/schema';
import { getAiConfig, isAiConfigured, missingApiKeyMessage } from '../src/lib/ai/provider';
import { violationsForSession } from '../src/lib/discipline';
import { closedTrades } from '../src/lib/queries';
import { getTradingRules, tradingRuleToConfig } from '../src/lib/trading-rules';
import { buildRescanTranscript } from '../src/lib/setup-rescan';
import { LAPSES, gradeTrade, type Grade } from '../src/lib/ai/trade-grading';
import type { SetupContext } from '../src/lib/ai/voice-synthesis';
import { GOLDEN_CASES, INVARIANCE_PAIRS } from '../evals/grading-cases';
import { agreement, distribution, modeShare, outcomeGap } from '../evals/grading-metrics';

const args = process.argv.slice(2);
const goldenOnly = args.includes('--golden');
const N = Number(args.find((a) => /^\d+$/.test(a)) ?? 20);
// Each golden/invariance case runs RUNS times: the model isn't deterministic,
// and one sample of a flaky case looks like a real pass or fail.
const runsArg = args.find((a) => a.startsWith('--runs='));
const RUNS = runsArg ? Number(runsArg.split('=')[1]) : 3;
const CONCURRENCY = 4;

let SETUPS: SetupContext[] = [];

interface Graded { grade: Grade | null; lapses: string[]; reason: string | null; caps: string[]; error?: string }

// Wall-clock ms per successful call, retries included: that's what the trader waits for.
const latencies: number[] = [];

async function grade(ticker: string, direction: string, transcript: string, ruleBreaks: string[] = []): Promise<Graded> {
  try {
    const t0 = Date.now();
    const out = await gradeTrade(SETUPS, { underlying: ticker, direction }, transcript, ruleBreaks);
    latencies.push(Date.now() - t0);
    const lapses = out.lapses ?? [];
    const caps = lapses.filter((c) => LAPSES[c]?.cap);
    return { grade: out.grade, lapses, reason: out.gradeReason, caps };
  } catch (err) {
    return { grade: null, lapses: [], reason: null, caps: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** Run tasks with a small concurrency cap (rate-limit friendly), keeping order. */
async function pool<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]);
      }
    }),
  );
  return results;
}

const pct = (x: number) => `${Math.round(x * 100)}%`;
const line = () => console.log('─'.repeat(78));

async function main() {
  if (!isAiConfigured()) {
    console.error(missingApiKeyMessage(getAiConfig()));
    process.exit(1);
  }
  const model = getAiConfig().models.grade;
  console.log(`\nGrading eval — model: ${model}`);

  SETUPS = (await db.select().from(setups).orderBy(asc(setups.number))).map((s) => ({
    number: s.number,
    name: s.name,
    description: s.description,
    entryCriteria: s.entryCriteria,
    idealConditions: s.idealConditions,
  }));

  const repeat = <T,>(items: T[]) => items.flatMap((item) => Array.from({ length: RUNS }, () => item));

  // 1. Golden cases — a case passes only if it passes in a majority of runs
  line();
  console.log(`1. GOLDEN CASES (${GOLDEN_CASES.length} × ${RUNS} runs)`);
  line();
  const goldenRuns = await pool(repeat(GOLDEN_CASES), async (c) => {
    const g = await grade(c.ticker, c.direction, c.transcript, c.ruleBreaks);
    const gradeOk = g.grade != null && c.expect.includes(g.grade);
    const capOk = (g.caps.length > 0) === c.expectHardCap;
    return { id: c.id, ...g, pass: gradeOk && capOk };
  });
  const golden = GOLDEN_CASES.map((c) => {
    const runs = goldenRuns.filter((r) => r.id === c.id);
    const passes = runs.filter((r) => r.pass).length;
    return { id: c.id, expect: c.expect, passes, pass: passes * 2 > runs.length, runs };
  });
  for (const r of golden) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id.padEnd(28)} ${r.passes}/${RUNS}  got ${r.runs.map((x) => x.grade ?? '-').join(' ')}  want ${r.expect.join('/')}`);
    for (const x of r.runs.filter((x) => !x.pass)) {
      console.log(`      ${x.grade ?? '-'} ${JSON.stringify(x.lapses)}${x.error ? `  ERROR ${x.error.slice(0, 60)}` : ''}`);
    }
  }
  const goldenPass = golden.filter((r) => r.pass).length;
  const goldenRate = goldenRuns.filter((r) => r.pass).length / goldenRuns.length;
  console.log(`→ ${goldenPass}/${golden.length} cases passed · ${pct(goldenRate)} of individual runs`);

  // 2. Outcome invariance — win and loss endings must get the same letter
  line();
  console.log(`2. OUTCOME INVARIANCE (${INVARIANCE_PAIRS.length} pairs × ${RUNS} runs: same trade, win vs loss)`);
  line();
  const invRuns = await pool(repeat(INVARIANCE_PAIRS), async (p) => {
    const [win, loss] = await Promise.all([
      grade(p.ticker, p.direction, `${p.body} ${p.win}`),
      grade(p.ticker, p.direction, `${p.body} ${p.loss}`),
    ]);
    return {
      id: p.id, win: win.grade, loss: loss.grade,
      winLapses: win.lapses, lossLapses: loss.lapses, error: win.error ?? loss.error,
      pass: win.grade != null && win.grade === loss.grade,
    };
  });
  const invariance = INVARIANCE_PAIRS.map((p) => {
    const runs = invRuns.filter((r) => r.id === p.id);
    const passes = runs.filter((r) => r.pass).length;
    return { id: p.id, passes, pass: passes * 2 > runs.length, runs };
  });
  for (const r of invariance) {
    console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id.padEnd(28)} ${r.passes}/${RUNS}  ${r.runs.map((x) => `${x.win ?? '-'}/${x.loss ?? '-'}`).join('  ')}  (win/loss)`);
  }
  for (const x of invRuns.filter((x) => !x.pass)) {
    console.log(`      ${x.id}: win ${JSON.stringify(x.winLapses)}  loss ${JSON.stringify(x.lossLapses)}${x.error ? `  ERROR ${x.error.slice(0, 60)}` : ''}`);
  }
  const invPass = invariance.filter((r) => r.pass).length;
  console.log(`→ ${invPass}/${invariance.length} stable`);

  // 3. Real hand-graded trades
  let real: { sample: unknown[]; summary: Record<string, unknown> } | null = null;
  if (!goldenOnly) {
    line();
    // Hand-graded = has a grade but no AI grade reason.
    const rows = await db
      .select({
        firstExecId: tradeAnnotations.firstExecId,
        human: tradeAnnotations.grade,
        thesis: tradeAnnotations.thesis,
        executionNotes: tradeAnnotations.executionNotes,
        ticker: trades.underlying,
        direction: trades.direction,
        pnl: trades.realizedPnl,
        sessionDate: trades.sessionDate,
      })
      .from(tradeAnnotations)
      .innerJoin(trades, eq(trades.firstExecId, tradeAnnotations.firstExecId))
      .where(and(isNotNull(tradeAnnotations.grade), isNull(tradeAnnotations.gradeReason)))
      .orderBy(asc(tradeAnnotations.firstExecId));
    const usable = rows.filter((r) => buildRescanTranscript(r).length > 0);
    const step = Math.max(1, Math.floor(usable.length / N));
    const picked = usable.filter((_, i) => i % step === 0).slice(0, N);

    console.log(`3. REAL TRADES (${picked.length} of ${usable.length} you graded by hand)`);
    line();
    const ruleRows = await getTradingRules();
    const sample = await pool(picked, async (r) => {
      // Same per-trade detections the app passes in (session sentiment only affects session-wide rules).
      const date = r.sessionDate!;
      // Only rules that existed that day: your hand grade couldn't count a rule written later.
      const rules = ruleRows.filter((x) => x.createdAt.toISOString().slice(0, 10) <= date).map(tradingRuleToConfig);
      const ruleBreaks = violationsForSession(date, await closedTrades({ from: date, to: date }), null, rules)
        .filter((v) => v.firstExecId === r.firstExecId).map((v) => v.title);
      const g = await grade(r.ticker, r.direction, buildRescanTranscript(r), ruleBreaks);
      return { firstExecId: r.firstExecId, ticker: r.ticker, date, pnl: r.pnl ?? 0, human: r.human!, ai: g.grade, lapses: g.lapses, ruleBreaks, caps: g.caps, reason: g.reason, error: g.error };
    });
    for (const s of sample) {
      console.log(`${s.ticker.padEnd(6)} ${s.date} ${String(Math.round(s.pnl)).padStart(6)}  you=${s.human.padEnd(2)}  ai=${s.ai ?? '-'}  ${JSON.stringify(s.lapses)}${s.ruleBreaks.length ? `  + ${s.ruleBreaks.join(', ')}` : ''}${s.error ? `  ERROR ${s.error.slice(0, 50)}` : ''}`);
    }
    const ok = sample.filter((s) => s.ai != null) as (typeof sample[number] & { ai: Grade })[];
    const agree = agreement(ok.map((s) => ({ ai: s.ai, human: s.human, pnl: s.pnl })));
    const summary = {
      graded: ok.length,
      errors: sample.length - ok.length,
      exactAgreement: agree.exact,
      withinOneAgreement: agree.withinOne,
      aiDistribution: distribution(ok.map((s) => s.ai)),
      humanDistribution: distribution(ok.map((s) => s.human)),
      aiModeShare: modeShare(ok.map((s) => s.ai)),
      aiOutcomeGap: outcomeGap(ok.map((s) => ({ grade: s.ai, pnl: s.pnl }))),
      humanOutcomeGap: outcomeGap(ok.map((s) => ({ grade: s.human, pnl: s.pnl }))),
    };
    line();
    console.log(`Agreement with you:  exact ${pct(agree.exact)}   within one letter ${pct(agree.withinOne)}`);
    console.log(`AI spread:   ${JSON.stringify(summary.aiDistribution)}   most common letter = ${pct(summary.aiModeShare)} of trades`);
    console.log(`Your spread: ${JSON.stringify(summary.humanDistribution)}`);
    console.log(`Winner-minus-loser gap (grade points): AI ${summary.aiOutcomeGap.toFixed(2)}   you ${summary.humanOutcomeGap.toFixed(2)}`);
    real = { sample, summary };
  }

  line();
  const sorted = [...latencies].sort((a, b) => a - b);
  const q = (p: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] / 1000 : 0);
  const latency = { calls: sorted.length, medianS: q(0.5), p90S: q(0.9) };
  console.log(`Latency: median ${latency.medianS.toFixed(1)}s · p90 ${latency.p90S.toFixed(1)}s over ${latency.calls} calls (concurrency ${CONCURRENCY})`);
  mkdirSync('eval-results', { recursive: true });
  const outPath = path.join('eval-results', `grading-eval-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(
    outPath,
    JSON.stringify({ runAt: new Date().toISOString(), model, runs: RUNS, latency, goldenRate, golden, invariance, real }, null, 2),
  );
  console.log(`Golden ${goldenPass}/${golden.length} · Invariance ${invPass}/${invariance.length} · written to ${outPath}`);

  await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  process.exit(goldenPass === golden.length && invPass === invariance.length ? 0 : 1);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
