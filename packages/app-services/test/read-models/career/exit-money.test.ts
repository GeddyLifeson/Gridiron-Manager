import { describe, expect, it } from 'vitest';
import { contract } from '@gm/career';
import { turnover, type loop } from '@gm/world';
import type { JobRecord } from '@gm/schema';
import { exitReason, monthOfDate, paymentsThrough, settleExit } from '../../../src/read-models/career/exit-money.ts';

// E3.3 money when the user leaves a job: owed pay after a firing, offset by new coaching pay, and the buyout
// on an early move, read from the career contract module.

const YEAR = 2030;
const draft = (seat: contract.SeatClass, tier: contract.ContractTier, pay: number): contract.CoachContract => ({
  ...contract.draftContract({ id: 1, coachId: 7, employerId: 10, jobId: 100, seatId: 'x', tier, seat, rung: seat === 'head_coach' ? 9 : 7, startYear: YEAR, firstYearPayCents: pay, years: 4 }, { next: () => 0.5 }),
  state: 'active',
});

function world(dayIndex: number, fired: boolean): loop.LiveWorld {
  const systemState = new Map<string, unknown>();
  if (fired) systemState.set(turnover.USER_SECURITY_KEY, { signs: [], memory: {}, exits: [{ kind: 'fired', season: YEAR + 1, week: 1, dayIndex, teamId: 10, seatId: 100, rung: 9, midSeason: false, role: 'head_coach' }] });
  return { seed: 'ab'.repeat(16), date: { seasonYear: YEAR + 1, dayIndex }, systemState } as unknown as loop.LiveWorld;
}

const job = (over: Partial<JobRecord>): JobRecord => ({ id: 200, teamId: 20, positionId: 'pos:offensive_coordinator', rung: 7, callsPlays: false, ...over } as JobRecord);

describe('exit money (E3.3)', () => {
  it('reads world day 0 as the start of the contract year (EX-1)', () => {
    expect(monthOfDate({ seasonYear: YEAR, dayIndex: 0 })).toBe(contract.monthIndex(YEAR, 1));
    expect(monthOfDate({ seasonYear: YEAR, dayIndex: 364 })).toBe(contract.monthIndex(YEAR, 12));
  });

  it('a fired pro head coach is owed the rest of his contract, reduced by his next coaching pay', () => {
    const c = draft('head_coach', 'pro', 1_200_000_00);
    const w = world(0, true);
    const e = settleExit(w, { jobId: 100, teamId: 10, ended: c }, null);
    expect(e.reason).toBe('fired_without_cause');
    // F-contract-0001: three years left of four, fully guaranteed.
    const left = contract.owedOnEnd(c, monthOfDate(w.date), 'fired_without_cause').owedCents;
    expect(contract.sum(e.owed)).toBe(left);
    expect(left).toBeGreaterThan(0);
    const end = monthOfDate(w.date) + 11;
    const idle = paymentsThrough(e, end, () => 0);
    expect(idle.every((p) => p.offsetCents === 0)).toBe(true);
    // F-contract-0002: a new job's pay offsets what the old club owes, floor zero.
    const working = paymentsThrough(e, end, () => 600_000_00);
    expect(working.every((p) => p.offsetCents === Math.min(p.scheduledCents, 50_000_00))).toBe(true);
    expect(working.reduce((a, p) => a + p.paidCents, 0)).toBeLessThan(idle.reduce((a, p) => a + p.paidCents, 0));
  });

  it('leaving early for another job runs the buyout clause; same club or an ended term moves nothing', () => {
    const c = draft('head_coach', 'power_four', 3_000_000_00);
    const w = world(30, false);
    const e = settleExit(w, { jobId: 100, teamId: 10, ended: c }, job({ positionId: 'pos:head_coach', rung: 9 }));
    expect(e.reason).toBe('left_for_job');
    const r = contract.leaveEarly(c, { month: monthOfDate(w.date), isPromotion: true, insideWindow: false, retiring: false });
    if (r.kind === 'owes' && r.amountCents > 0) {
      expect(e.buyout?.amountCents).toBe(r.amountCents);
      expect(e.buyout!.totalCents).toBeGreaterThanOrEqual(r.amountCents);
    } else expect(e.buyout).toBeNull();
    expect(exitReason(w, { jobId: 100, teamId: 10, ended: c }, job({ teamId: 10 }), monthOfDate(w.date))).toBe('same_employer');
    expect(exitReason(w, { jobId: 100, teamId: 10, ended: c }, null, contract.termEnd(c))).toBe('term_over');
    expect(exitReason(w, { jobId: 100, teamId: 10, ended: c }, null, monthOfDate(w.date))).toBe('head_coach_changed');
  });

  it('an assistant released by a new head coach is owed under the head coach change terms', () => {
    const c = draft('assistant', 'power_four', 900_000_00);
    const w = world(0, false);
    const e = settleExit(w, { jobId: 100, teamId: 10, ended: c }, null);
    expect(e.reason).toBe('head_coach_changed');
    expect(contract.sum(e.owed)).toBe(contract.owedOnEnd(c, monthOfDate(w.date), 'head_coach_changed').owedCents);
  });
});
