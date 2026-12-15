// Pure scoring helpers for the grading eval (no I/O, so they're unit-tested).
import { GRADES, type Grade } from '../src/lib/ai/trade-grading';

/** A=4 … F=0. Old +/- grades ('B+') count as their letter. */
export function gradePoints(g: string): number | null {
  const i = GRADES.indexOf(g.trim().charAt(0).toUpperCase() as Grade);
  return i < 0 ? null : GRADES.length - 1 - i;
}

export function distribution(grades: string[]): Record<Grade, number> {
  const out = Object.fromEntries(GRADES.map((g) => [g, 0])) as Record<Grade, number>;
  for (const g of grades) {
    const p = gradePoints(g);
    if (p != null) out[GRADES[GRADES.length - 1 - p]]++;
  }
  return out;
}

/** Share of the most common grade: 1.0 means every trade got the same letter. */
export function modeShare(grades: string[]): number {
  if (grades.length === 0) return 0;
  return Math.max(...Object.values(distribution(grades))) / grades.length;
}

export interface Pair { ai: string; human: string; pnl: number }

export function agreement(pairs: Pair[]) {
  const diffs = pairs.map((p) => Math.abs(gradePoints(p.ai)! - gradePoints(p.human)!));
  const n = diffs.length || 1;
  return {
    exact: diffs.filter((d) => d === 0).length / n,
    withinOne: diffs.filter((d) => d <= 1).length / n,
  };
}

/**
 * Outcome bias: mean grade points on winners minus on losers. Near 0 means the
 * grade ignores P&L. Some gap is expected (good process tends to win more), so
 * read it next to the human's own gap, not against zero.
 */
export function outcomeGap(rows: { grade: string; pnl: number }[]): number {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
  const pts = (r: { grade: string }) => gradePoints(r.grade) ?? 0;
  return mean(rows.filter((r) => r.pnl > 0).map(pts)) - mean(rows.filter((r) => r.pnl <= 0).map(pts));
}
