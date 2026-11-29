import { describe, expect, it } from 'vitest';
import { stream, seedFromHex } from '@gm/engine-core';
import { interviews } from '@gm/career';
import { turnover, type loop } from '@gm/world';
import { hiringHost, HIRING_KEY } from '../../../src/read-models/interviews/hiring.ts';

// A stub save holding one staged search (the world's own staging is tested in world/test/turnover/user-staff).
const SEAT = 70;
function stubWorld(delegateTo: number | null): loop.LiveWorld {
  const s = stream(seedFromHex('1'), 'test.hiring', []);
  const opening: interviews.Opening = { seatId: SEAT, positionId: 'pos:position_coach', rung: 3, group: 'position', side: 'defense', level: 'pro' };
  const pool: interviews.Applicant[] = [11, 12, 13, 14].map((id) => ({
    personId: id, beliefs: interviews.drawBeliefs(null, stream(seedFromHex('1'), 'b', [id])), record: 0.5, tie: 0,
    referrals: [{ refereeId: 90, regard: 0.8, tieToHirer: 40 }], craft: 0,
  }));
  const res = interviews.runSearch({ opening, panel: [], pool, stream: s, offer: () => false });
  const row: turnover.StaffSearchSeat = {
    seatId: SEAT, teamId: 1, season: 2026, opening, outcome: { ...res, offered: [], declined: [], hired: null },
    referrals: pool.map((a) => ({ personId: a.personId, referrals: a.referrals })), delegateTo, pending: null, offered: [], declined: [], status: 'open', hired: null,
  };
  const name = (first: string) => ({ name: { first, last: 'Coach' } });
  const people = new Map<number, unknown>([[11, name('Al')], [12, name('Bo')], [13, name('Cy')], [14, name('Di')], [90, name('Ref')], [5, name('Lead')]]);
  return {
    people, teams: [{ id: 1, identity: { name: 'Bayport' } }], jobs: new Map([[SEAT, { id: SEAT, teamId: 1, rung: 3, catalogueId: 'none', positionId: 'pos:position_coach', holderPersonId: null }]]),
    systemState: new Map<string, unknown>([[turnover.USER_STAFF_KEY, { seats: [row] }]]),
  } as unknown as loop.LiveWorld;
}

describe('hiring desk over the staged search (people.hiring)', () => {
  it('shows the interviewed candidates with their answers, referees and graded work, and no score', () => {
    const h = hiringHost(stubWorld(5));
    const v = h.view()!;
    expect(v.stage).toBe('reviewing');
    expect(v.opening.team).toBe('Bayport');
    expect(v.candidates.length).toBeGreaterThan(0);
    const c = v.candidates[0]!;
    expect(c.answers.some((a) => a.said !== null)).toBe(true);
    expect(c.referrals[0]).toEqual({ name: 'Ref Coach', says: 'strong_backing', toYou: 'known' });
    expect(c.tasks.some((t) => t.grade !== null)).toBe(true);
    expect(JSON.stringify(v)).not.toMatch(/"(fit|score|craft|beliefs?|read)":/);
    expect(v.delegateTo).toBe('Lead Coach');
  });

  it('keeps his marks and passes in the save and sends an offer to the world as a command', () => {
    const w = stubWorld(null);
    const h = hiringHost(w);
    const [a, b] = h.view()!.candidates;
    const q = a!.answers[0]!.questionId;
    expect(h.act({ kind: 'mark', personId: a!.personId, questionId: q, mark: 'with' }).ok).toBe(true);
    expect(h.act({ kind: 'pass', personId: b!.personId }).ok).toBe(true);
    expect(w.systemState.get(HIRING_KEY)).toBeTruthy();
    expect(h.view()!.candidates[0]!.withYou).toBe(1);
    expect(h.act({ kind: 'delegate' })).toEqual({ ok: false, key: 'hiring.cannot_delegate' });
    expect(h.act({ kind: 'offer', personId: a!.personId }).ok).toBe(true);
    expect(turnover.userStaffOf(w).seats[0]!.pending).toEqual({ kind: 'offer', personId: a!.personId });
    expect(h.view()!.stage).toBe('offer_out');
    expect(h.act({ kind: 'offer', personId: a!.personId }).ok).toBe(false);
  });
});
