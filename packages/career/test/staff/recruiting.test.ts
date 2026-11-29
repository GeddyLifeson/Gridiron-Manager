// Judging assistants on their area's signees (gap 3): demonstrated counts, no rating.
import { describe, expect, it } from 'vitest';
import { judgeRecruiters, recruitingRecordRows } from '../../src/staff/recruiting.ts';

const row = (staffId: number, areaOffered: number, areaOfferedSigned: number, signees = areaOfferedSigned) =>
  ({ staffId, signees, areaSignees: areaOfferedSigned, areaOffered, areaOfferedSigned, starSum: signees * 3, ranked: 0 });

describe('judging recruiters', () => {
  it('holds each coach to his own staff, and skips a thin sample', () => {
    const j = judgeRecruiters([row(1, 10, 6), row(2, 10, 2), row(3, 10, 4), row(4, 2, 2)], 2027);
    expect(j.map((x) => x.verdict)).toEqual(['above_staff', 'below_staff', 'with_staff', 'too_few_offers']);
    expect(j[0]!.line).toBe('2027 class: signed 6, 6 of 10 offered in his area');
    const rec = recruitingRecordRows(j, false);
    expect(rec.map((r) => [r.coachId, r.payload.aboveExpectation])).toEqual([[1, true], [2, false], [3, false]]);
    expect(rec[0]!.payload.dutyFamily).toBe('recruiting');
  });
});
