import { describe, it, expect } from 'vitest';
import { GRADE_SYSTEM, TradeGradeSchema, gradeFromLapses } from './trade-grading';

describe('TradeGradeSchema', () => {
  it('accepts lapse codes and a null reason for an ungradable account', () => {
    expect(TradeGradeSchema.parse({ gradable: true, lapses: ['early_entry'], gradeReason: 'Wait for the flip.' }).lapses).toEqual(['early_entry']);
    expect(TradeGradeSchema.parse({ gradable: false, lapses: [], gradeReason: null }).gradeReason).toBeNull();
  });
});

describe('GRADE_SYSTEM', () => {
  it('lists every lapse code the arithmetic knows about', () => {
    for (const code of ['early_entry', 'revenge_trade', 'broke_own_rule', 'stop_widened']) {
      expect(GRADE_SYSTEM).toContain(`- ${code}:`);
    }
  });
});

describe('gradeFromLapses', () => {
  it('bands 100 minus the deductions into A/B/C/D/F', () => {
    expect(gradeFromLapses([])).toBe('A'); // 100
    expect(gradeFromLapses(['missing_setup_condition'])).toBe('A'); // 90
    expect(gradeFromLapses(['early_entry'])).toBe('B'); // 88: front-running alone is a B
    expect(gradeFromLapses(['early_entry', 'missing_setup_condition'])).toBe('C'); // 78
    expect(gradeFromLapses(['early_entry', 'missing_setup_condition', 'held_past_kill'])).toBe('D'); // 63
  });

  it('counts a repeated code once, ignores unknown codes, and clamps each category at zero', () => {
    expect(gradeFromLapses(['early_entry', 'early_entry', 'made_up_code'])).toBe('B'); // 88
    expect(gradeFromLapses(['missing_setup_condition', 'close_enough_setup', 'no_thesis'])).toBe('B'); // setup 23 → 20 lost, 80
    expect(gradeFromLapses(['early_entry', 'chased_entry'])).toBe('B'); // entry 18 → 15 lost, 85
    expect(gradeFromLapses(['repeated_reentry'])).toBe('B'); // 88
  });

  it('takes a letter per rule break, whether detected or named by the trader', () => {
    expect(gradeFromLapses(['broke_own_rule'])).toBe('B'); // 89: one break rules out an A
    expect(gradeFromLapses([], 1)).toBe('B');
    expect(gradeFromLapses(['limit_breach'], 1)).toBe('C'); // 78: 0DTE + over the outlay cap
    expect(gradeFromLapses([], 3)).toBe('D'); // 67
    expect(gradeFromLapses(['loss_mindset'], 1)).toBe('B'); // 83: HOOD 12/10
    expect(gradeFromLapses(['limit_breach', 'loss_mindset'], 1)).toBe('C'); // 72: GOOG 12/11
  });

  it('caps at D for one hard-cap lapse and F for two', () => {
    expect(gradeFromLapses(['past_daily_loss_limit'])).toBe('D'); // 90 points, capped
    expect(gradeFromLapses(['revenge_trade'])).toBe('D'); // 94 points, capped
    expect(gradeFromLapses(['stop_widened', 'averaged_down'])).toBe('F');
    expect(gradeFromLapses(['revenge_trade', 'past_daily_loss_limit'])).toBe('F');
  });
});
