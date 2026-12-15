// ── Trade grading — its own call and model slot ('grade') ────────────────────
// Split from voice synthesis so the notes can come back fast from a cheap model
// while the grade uses a stronger one. Model choice is measured by
// `npm run eval:grading`; see .env.example OPENROUTER_GRADE_MODEL.
import { z } from 'zod';
import { generateStructuredObject } from './provider';
import { retryTransient } from './coach';
import { buildUserMessage, type SetupContext, type TradeContext } from './voice-synthesis';

export const GRADES = ['A', 'B', 'C', 'D', 'F'] as const;
export type Grade = (typeof GRADES)[number];

// ── Rubric (process over outcome) ────────────────────────────────────────────
// The model only names which lapses happened; points and caps live here, so the
// arithmetic can't drift. Weights follow the PM/risk-desk rubric (100 points).
const CATEGORY_MAX = {
  // Entry 15 / sizing 10 (draft had 10 / 15) so the 12-point early_entry isn't clamped away.
  setup: 20, risk: 20, sizing: 10, entry: 15, management: 20, discipline: 10, judgment: 5,
} as const;
type Category = keyof typeof CATEGORY_MAX;

/** Each broken trading rule costs about one letter on its own: 1 → B at best, 2 → C, 3 → D. */
const RULE_BREAK_POINTS = 11;

/** `ruleBreak` lapses cost RULE_BREAK_POINTS outside the category clamps, so several can stack. */
type Lapse = { when: string; cap?: true } & ({ category: Category; points: number } | { ruleBreak: true });

export const LAPSES: Record<string, Lapse> = {
  missing_setup_condition: { category: 'setup', points: 10, when: 'the trader says a condition their setup requires was missing (a condition they simply don\'t mention is NOT missing)' },
  close_enough_setup: { category: 'setup', points: 5, when: 'forced a "close enough" setup, or a reasoned trade outside the playbook' },
  no_thesis: { category: 'setup', points: 8, when: 'no reason for the trade is given at all' },
  no_stop: { category: 'risk', points: 20, cap: true, when: 'the trader says they had no stop or exit plan at all (a loosely placed stop is still a stop)' },
  stop_set_after_entry: { category: 'risk', points: 10, when: 'the stop was only decided after entering' },
  poor_reward_risk: { category: 'risk', points: 6, when: 'target barely bigger than the risk, with no reason given' },
  oversized_slightly: { category: 'sizing', points: 5, when: 'size somewhat above their normal risk' },
  oversized_heavily: { category: 'sizing', points: 10, when: 'size well above normal (e.g. doubled)' },
  limit_breach: { ruleBreak: true, when: 'went over their stated position, outlay or size cap (size only; other rule breaks are broke_own_rule)' },
  // 12, not the draft rubric's 4: front-running is a rule break (Rule 3), which the trader grades ~C.
  early_entry: { category: 'entry', points: 12, when: 'the trader says they entered before the signal or confirmation (anticipated it, front-ran the level, didn\'t wait for it to hold/flip). Entering on the rejection, retest or reclaim itself is NOT early, and neither is leaving confirmation unmentioned' },
  chased_entry: { category: 'entry', points: 6, when: 'chased an already extended move' },
  ignored_liquidity: { category: 'entry', points: 3, when: 'ignored a wide spread or thin liquidity' },
  stop_widened: { category: 'management', points: 12, cap: true, when: 'moved the stop FURTHER from entry or removed it (breakeven or tighter is NOT widening; getting stopped out is NOT widening)' },
  averaged_down: { category: 'management', points: 12, cap: true, when: 'added to a losing position against plan' },
  emotional_exit: { category: 'management', points: 6, when: 'exited on fear or impulse before stop or target, not on a planned rule' },
  held_past_kill: { category: 'management', points: 15, when: 'held after their own exit criteria were hit' },
  repeated_reentry: { category: 'management', points: 12, when: 'kept re-entering the same failed setup (several attempts) instead of stepping away' },
  past_daily_loss_limit: { category: 'discipline', points: 10, cap: true, when: 'took this trade after already hitting the day\'s loss limit / day stop' },
  revenge_trade: { category: 'discipline', points: 6, cap: true, when: 'the trade itself exists because of frustration or wanting money back: taken without a real setup, or after they say they should have stopped for the day. If they describe a valid setup and a stop or a managed exit, use loss_mindset instead' },
  loss_mindset: { category: 'discipline', points: 6, when: 'a valid, managed trade where an earlier loss still affected their thinking (wanting to get back to even, not go red, or be more aggressive)' },
  // Added after every model mapped "Rule 6 violation" (entered while managing another trade) to limit_breach.
  broke_own_rule: { ruleBreak: true, when: 'LAST RESORT: the trader names a broken rule of their own (e.g. "Rule 6 violation: entered while managing another trade") and no specific code above or below describes it. If the mistake is a widened stop, averaging down, chasing, an early entry, oversizing etc., use that code instead' },
  ignored_context: { category: 'judgment', points: 3, when: 'ignored obvious market context (trend, volatility, time of day)' },
  no_invalidation: { category: 'judgment', points: 2, when: 'no sense of what would prove the idea wrong' },
};

/**
 * Rubric arithmetic: deduct each distinct lapse once, clamp per category, take off
 * the rule breaks, band, then apply hard caps. `detectedBreaks` is how many rules
 * the app itself flagged on this trade.
 */
export function gradeFromLapses(codes: string[], detectedBreaks = 0): Grade {
  const known = [...new Set(codes)].filter((c) => c in LAPSES).map((c) => LAPSES[c]);
  const lost = { setup: 0, risk: 0, sizing: 0, entry: 0, management: 0, discipline: 0, judgment: 0 };
  let breaks = detectedBreaks;
  for (const l of known) {
    if ('ruleBreak' in l) breaks += 1;
    else lost[l.category] += l.points;
  }
  const total = (Object.keys(CATEGORY_MAX) as Category[]).reduce(
    (sum, c) => sum + Math.max(0, CATEGORY_MAX[c] - lost[c]),
    0,
  ) - breaks * RULE_BREAK_POINTS;
  const banded: Grade = total >= 90 ? 'A' : total >= 80 ? 'B' : total >= 70 ? 'C' : total >= 60 ? 'D' : 'F';
  const caps = known.filter((l) => l.cap).length;
  if (caps >= 2) return 'F';
  if (caps === 1 && GRADES.indexOf(banded) < GRADES.indexOf('D')) return 'D';
  return banded;
}

// ── Schema and prompt ────────────────────────────────────────────────────────
export const TradeGradeSchema = z.object({
  gradable: z.boolean(),
  // Plain strings, not an enum: one misspelt code shouldn't fail the whole call.
  lapses: z.array(z.string()),
  gradeReason: z.string().nullable(),
});
export type TradeGradeOutput = z.infer<typeof TradeGradeSchema>;

export const GRADE_SYSTEM = `You grade a day trader's account of a single US equity options trade (long calls/puts, scaling out with partials and a trailed runner) for the quality of its PROCESS.

You are given, in the user message: the trade (ticker, and direction of the option position: "long" means they bought the contract, so buying puts on a bearish idea is also "long"), the trader's setup playbook (numbered), any rule breaks the app already detected, and the trader's own account, which may be a rambling voice transcript or written notes.

Grade only the process. You are not told the P&L and must not infer or reward the result: a well-run losing trade grades high, a reckless winner grades low. Use only what the trader knew at entry; what price did after they exited ("it then went to my target") is hindsight and is not a lapse.

Produce three fields:
- gradable: false only if the account says nothing about how the trade was taken or managed; otherwise true.
- lapses: the codes below that the account clearly shows, each at most once, else []. Only list a lapse the trader's own words support. Silence is not a lapse: if they never mention size, there is no sizing lapse. Getting stopped out at a planned stop is not a lapse. Pick the one code that best fits each mistake; do not list several codes for the same mistake. Detected rule breaks are already scored: never list a code for one of them, even when the trader talks about it.
- gradeReason: one concise coaching note on the most serious lapse or rule break (detected ones included) and the single most important fix. If there are none, say what was done well. Do not mention the P&L or whether the trade won. Use null only when gradable is false.

Lapse codes:
${Object.entries(LAPSES).map(([code, l]) => `- ${code}: ${l.when}`).join('\n')}`;

const GRADE_JSON_INSTRUCTION = `The JSON object must have this exact shape:
{
  "gradable": true,
  "lapses": ["early_entry"],
  "gradeReason": "string"
}`;

export interface TradeGrade {
  grade: Grade | null;
  gradeReason: string | null;
  lapses: string[];
}

/** Grade one trade from the trader's account. Throws on API errors. */
export async function gradeTrade(
  setups: SetupContext[],
  ctx: TradeContext,
  transcript: string,
  /** Titles of the rules the app's detectors flagged on this trade. */
  ruleBreaks: string[] = [],
): Promise<TradeGrade> {
  const detected = ruleBreaks.length ? ruleBreaks.map((t) => `- ${t}`).join('\n') : 'None';
  const out = await retryTransient(() => generateStructuredObject({
    feature: 'grade',
    // Headroom for models that think before answering; the answer itself is tiny.
    maxTokens: 16000,
    // No reasoningEffort, for the same reason as voice: on optional-reasoning
    // models (haiku, gemini-flash-lite) the hint turns thinking ON.
    system: GRADE_SYSTEM,
    user: `## Rule breaks already detected\n${detected}\n\n${buildUserMessage(setups, ctx, transcript)}`,
    schema: TradeGradeSchema,
    jsonInstruction: GRADE_JSON_INSTRUCTION,
    label: 'Trade grading',
  }));
  const lapses = out.lapses ?? [];
  if (!out.gradable) return { grade: null, gradeReason: null, lapses };
  return { grade: gradeFromLapses(lapses, ruleBreaks.length), gradeReason: out.gradeReason, lapses };
}
