// Judging assistants on their area's signees (gap 3): demonstrated counts, no rating, an exact test.
import { describe, expect, it } from 'vitest';
import { binomialTails, judgeRecruiters, recruitingRecordRows } from '../../src/staff/recruiting.ts';

const row = (staffId: number, areaOffered: number, areaOfferedSigned: number, signees = areaOfferedSigned) =>
  ({ staffId, signees, areaSignees: areaOfferedSigned, areaOffered, areaOfferedSigned, starSum: signees * 3, ranked: 0 });

describe('judging recruiters', () => {
  it('reads exact binomial tails', () => {
    const t = binomialTails(3, 5, 0.5);
    expect(t.atLeast).toBeCloseTo(0.5, 12);
    expect(t.atMost).toBeCloseTo(26 / 32, 12);
    expect(binomialTails(0, 4, 0).atMost).toBe(1);
    expect(binomialTails(4, 4, 1).atLeast).toBe(1);
  });

  it('holds each coach to the rest of his staff at the 5 percent level, and skips a sample that cannot show it', () => {
    const j = judgeRecruiters([row(1, 10, 9), row(2, 10, 0), row(3, 10, 4), row(4, 2, 2), row(5, 10, 4)], 2027);
    expect(j.map((x) => x.verdict)).toEqual(['above_staff', 'below_staff', 'with_staff', 'too_few_offers', 'with_staff']);
    expect(j[0]!.line).toBe('2027 class: signed 9, 9 of 10 offered in his area');
    // A gap a margin rule would call a difference is chance on ten offers: 6 of 10 against a staff at 4 in 10.
    expect(judgeRecruiters([row(1, 10, 6), row(2, 10, 4), row(3, 10, 4), row(4, 10, 4)], 2027)[0]!.verdict).toBe('with_staff');
    const rec = recruitingRecordRows(j, false);
    expect(rec.map((r) => [r.coachId, r.payload.aboveExpectation])).toEqual([[1, true], [2, false], [3, false], [5, false]]);
    expect(rec[0]!.payload.dutyFamily).toBe('recruiting');
  });
});
