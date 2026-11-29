// The seat team's practice ledger (D7.2.1, D7.7.1): blocks add up per player and week, a new season starts it
// again, and a ledger entry becomes the in-season window's reps (game part plus the average practice week).
// Reps below are test values, not football facts.
import { describe, expect, it } from 'vitest';
import { development } from '@gm/league';
import { practiceLedgerOf, recordPracticeReps, inSeasonWeeklyReps, seasonPracticeReps } from '../../src/turnover/practice-ledger.ts';
import type { LiveWorld } from '../../src/loop/types.ts';

const n = development.devNumbers();
const fake = (year: number, week: number): LiveWorld => ({ date: { seasonYear: year }, week, systemState: new Map() }) as unknown as LiveWorld;

describe('practice ledger', () => {
  it('sums blocks, counts weeks once and restarts in a new season', () => {
    const w = fake(2026, 3);
    recordPracticeReps(w, 7, new Map([['5', { hands: 10 }]]));
    recordPracticeReps(w, 7, new Map([['5', { hands: 4, tackling: 1 }]]));
    expect(practiceLedgerOf(w)!.players['5']).toEqual({ weeks: 1, lastWeek: 3, reps: { hands: 14, tackling: 1 } });
    (w as { week: number }).week = 4;
    recordPracticeReps(w, 7, new Map([['5', { hands: 6 }]]));
    expect(practiceLedgerOf(w)!.players['5']!.weeks).toBe(2);
    expect(seasonPracticeReps(w).get(5)!.reps.hands).toBe(20);
    (w as { date: { seasonYear: number } }).date.seasonYear = 2027;
    expect(seasonPracticeReps(w).size).toBe(0);
    recordPracticeReps(w, 7, new Map([['9', { hands: 1 }]]));
    expect(Object.keys(practiceLedgerOf(w)!.players)).toEqual(['9']);
  });

  it('gives the game part on every worked attribute plus the scaled practice week', () => {
    const worked = development.WORKED[development.familyOf('WR')];
    const share = development.num(n, 'reps.inSeasonTechniqueShare');
    const def = development.num(n, 'reps.default.inSeason.starter');
    const none = inSeasonWeeklyReps(n, 'WR', 'starter', { weeks: 2, lastWeek: 2, reps: {} });
    for (const a of worked) expect(none[a]).toBeCloseTo(def * (1 - share), 9);
    const some = inSeasonWeeklyReps(n, 'WR', 'starter', { weeks: 2, lastWeek: 2, reps: { hands: 40 } });
    expect(some.hands! - none.hands!).toBeCloseTo(20 * development.num(n, 'reps.practiceCreditScale.starter'), 9);
  });

  it('a year plan with in-season reps changes only the in-season window', () => {
    const reps = { hands: 33 };
    const plan = development.teachingYearPlan(n, 'starter', 'WR', 1, reps);
    const base = development.teachingYearPlan(n, 'starter', 'WR', 1);
    plan.forEach((w, i) => (w.window === 'inSeason' ? expect(w.reps).toEqual(reps) : expect(w).toEqual(base[i])));
  });
});
