import { describe, it, expect } from 'vitest';
import { agreement, distribution, gradePoints, modeShare, outcomeGap } from './grading-metrics';

describe('grading metrics', () => {
  it('maps letters (and old +/- grades) to points', () => {
    expect(gradePoints('A')).toBe(4);
    expect(gradePoints('C-')).toBe(2);
    expect(gradePoints('F')).toBe(0);
    expect(gradePoints('?')).toBeNull();
  });

  it('counts the distribution and flags a single-grade collapse', () => {
    expect(distribution(['A', 'B+', 'B'])).toEqual({ A: 1, B: 2, C: 0, D: 0, F: 0 });
    expect(modeShare(['C', 'C-', 'C+'])).toBe(1);
  });

  it('measures exact and within-one agreement', () => {
    const r = agreement([
      { ai: 'A', human: 'A', pnl: 1 },
      { ai: 'B', human: 'A-', pnl: 1 },
      { ai: 'D', human: 'A', pnl: 1 },
    ]);
    expect(r.exact).toBeCloseTo(1 / 3);
    expect(r.withinOne).toBeCloseTo(2 / 3);
  });

  it('computes the winner-minus-loser grade gap', () => {
    expect(outcomeGap([{ grade: 'A', pnl: 10 }, { grade: 'C', pnl: -10 }])).toBe(2);
  });
});
