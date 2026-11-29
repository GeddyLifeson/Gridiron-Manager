// Gap 3: a closed class writes one `record_unit_result` row per judged area recruiter (F-recruiting-area-0005).
import type { recruiting } from '@gm/league';
import { describe, expect, it } from 'vitest';
import { emitRecruiterJudgements } from '../../src/recruiting/step.ts';
import type { StepContext } from '../../src/loop/types.ts';

function stateWith(signedTx: number, signedFl: number): recruiting.RecruitingState {
  const prospects: Record<number, unknown> = {};
  const status: Record<number, unknown> = {};
  const offers: unknown[] = [];
  let id = 1;
  for (const [region, signed] of [['TX', signedTx], ['FL', signedFl]] as const) {
    for (let i = 0; i < 4; i++, id++) {
      prospects[id] = { personId: id, classYear: 2030, region, circle: [] };
      status[id] = { status: i < signed ? 'signed' : 'committed', teamId: i < signed ? 10 : 99 };
      offers.push({ prospectId: id, teamId: 10, day: 1, committable: true });
    }
  }
  return { prospects, status, offers, ties: {}, areas: { 10: { 1: ['TX'], 2: ['FL'] } }, credit: {} } as unknown as recruiting.RecruitingState;
}

function run(state: recruiting.RecruitingState, tier: 1 | 2 | 3) {
  const rows: Parameters<StepContext['emit']>[0][] = [];
  const ctx = { world: { date: { seasonYear: 2030, week: 10 } }, tierOfTeam: () => tier, emit: (i: Parameters<StepContext['emit']>[0]) => { rows.push(i); return i; } } as unknown as StepContext;
  emitRecruiterJudgements(ctx, state, 2030);
  return rows;
}

describe('recruiter judgements into the career record', () => {
  it('writes a unit result for each judged area recruiter, above or below his staff', () => {
    const rows = run(stateWith(3, 1), 1);
    expect(rows.map((r) => [r.actors![0]!.personId, r.payload!.aboveExpectation])).toEqual([[1, true], [2, false]]);
    for (const r of rows) {
      expect(r).toMatchObject({ type: 'record_unit_result', teamId: 10, witnesses: { kind: 'public' }, tier: 1 });
      expect(r.actors).toEqual([{ personId: r.actors![0]!.personId, role: 'coach' }]);
      expect(r.payload).toMatchObject({ dutyFamily: 'recruiting', unit: 'recruiting_area', simulated: false });
    }
  });

  it('writes nothing for a team farther out than the record type keeps (MA-66)', () => {
    expect(run(stateWith(3, 1), 3)).toEqual([]);
  });
});
