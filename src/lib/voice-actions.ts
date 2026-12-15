'use server';

import { aiConfigured } from '@/lib/ai/client';
import { closedTrades, getSession, getSetups, getTradeByExecId } from '@/lib/queries';
import { violationsForSession } from '@/lib/discipline';
import { getRuleConfigs } from '@/lib/trading-rules';
import { synthesizeTradeNotes, type TradeContext } from '@/lib/ai/voice-synthesis';
import { gradeTrade, type TradeGrade } from '@/lib/ai/trade-grading';
import { buildSetupSuggestion, type SetupMatchConfidence, type SetupSuggestion } from '@/lib/setup-suggestions';
import {
  getAiConfig,
  invalidApiKeyMessage,
  isAiAuthenticationError,
  isAiRateLimitError,
  missingApiKeyMessage,
} from '@/lib/ai/provider';

export interface VoiceFillResult {
  setupNumber: number | null;
  setupMatchConfidence: SetupMatchConfidence;
  setupMatchReason: string;
  setupSuggestion: SetupSuggestion | null;
  thesis: string;
  executionNotes: string;
}

async function loadSetups() {
  return (await getSetups()).map((s) => ({
    number: s.number,
    name: s.name,
    description: s.description,
    entryCriteria: s.entryCriteria,
    idealConditions: s.idealConditions,
  }));
}

/** Shared guards and error mapping for the voice-panel AI calls. */
async function runVoiceCall<T>(transcript: string, call: () => Promise<T>): Promise<T> {
  const config = getAiConfig();
  if (!transcript || !transcript.trim()) {
    throw new Error('Nothing to synthesize — record a voice note first.');
  }
  if (!aiConfigured()) {
    throw new Error(missingApiKeyMessage(config));
  }
  try {
    return await call();
  } catch (err) {
    if (isAiAuthenticationError(err)) {
      throw new Error(invalidApiKeyMessage(config));
    }
    if (isAiRateLimitError(err)) {
      throw new Error('Rate limited by the API — try again in a minute');
    }
    throw err;
  }
}

/** Notes + setup match (fast 'voice' model). The grade comes from gradeTradeAction, run alongside. */
export async function synthesizeTradeNotesAction(
  transcript: string,
  ctx: TradeContext,
): Promise<VoiceFillResult> {
  return runVoiceCall(transcript, async () => {
    const setups = await loadSetups();
    const out = await synthesizeTradeNotes(setups, ctx, transcript);
    const confidence = out.setupMatchConfidence;
    const setupNumber =
      (confidence === 'high' || confidence === 'medium') &&
      out.setupNumber != null &&
      setups.some((s) => s.number === out.setupNumber)
        ? out.setupNumber
        : null;
    return {
      setupNumber,
      setupMatchConfidence: confidence,
      setupMatchReason: out.setupMatchReason,
      setupSuggestion: buildSetupSuggestion(out),
      thesis: out.thesis ?? '',
      executionNotes: out.executionNotes ?? '',
    };
  });
}

/** Rules the day page's detectors flag on this one trade. Titles only: details can quote P&L. */
async function loadRuleBreaks(firstExecId: string): Promise<string[]> {
  const date = (await getTradeByExecId(firstExecId))?.trade.sessionDate;
  if (!date) return [];
  const [dayTrades, session, rules] = await Promise.all([
    closedTrades({ from: date, to: date }),
    getSession(date),
    getRuleConfigs(),
  ]);
  return violationsForSession(date, dayTrades, session?.sentiment ?? null, rules)
    .filter((v) => v.firstExecId === firstExecId)
    .map((v) => v.title);
}

/** Process grade from the rubric ('grade' model). Never sees P&L. */
export async function gradeTradeAction(transcript: string, ctx: TradeContext, firstExecId: string): Promise<TradeGrade> {
  return runVoiceCall(transcript, async () => {
    const [setups, ruleBreaks] = await Promise.all([loadSetups(), loadRuleBreaks(firstExecId)]);
    return gradeTrade(setups, ctx, transcript, ruleBreaks);
  });
}
