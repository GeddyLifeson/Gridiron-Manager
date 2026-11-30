// Bulk free-agent signing (full-app test: the college roster moves screen froze for ~5 minutes because the league
// state was copied once per player). The bulk pass must give the same state as one signing after another.
import { describe, expect, it } from 'vitest';
import { applyEvent, applyTransaction, emptyLeagueRosters, signFreeAgentsInBulk, type LeagueRosters, type PlayerFacts } from '../../src/roster/index.ts';
import { PRO, facts, ok } from './helpers.ts';

function base(clubs: number, perClub: number): LeagueRosters {
  const ids = Array.from({ length: clubs }, (_, i) => i + 1);
  const all: PlayerFacts[] = [];
  for (const c of ids) for (let i = 1; i <= perClub; i++) all.push(facts(c * 1000 + i));
  return ok(applyEvent(emptyLeagueRosters(2026, ids, { dayIndex: 200, hour: 10 }), { type: 'set_player_facts', facts: all }, PRO));
}

function oneByOne(s: LeagueRosters, signings: { clubId: number; personIds: number[] }[]): { state: LeagueRosters; refused: { clubId: number; rule: string }[] } {
  const refused: { clubId: number; rule: string }[] = [];
  for (const { clubId, personIds } of signings) {
    for (const personId of personIds) {
      const t = applyTransaction(s, { type: 'sign_free_agent', clubId, personId }, PRO);
      if (t.ok) s = t.state; else { refused.push({ clubId, rule: t.rule }); break; }
    }
  }
  return { state: s, refused };
}

describe('signFreeAgentsInBulk (C5.7.1)', () => {
  it('matches one signing after another, including a club stopped at its limit and a player signed twice', () => {
    const s = base(3, 95); // the offseason limit is 90: each club's 91st signing is refused
    const signings = [1, 2, 3].map((c) => ({ clubId: c, personIds: Array.from({ length: 95 }, (_, i) => c * 1000 + i + 1) }));
    signings[2]!.personIds.splice(5, 0, 1001); // club 3 tries to sign club 1's player
    const want = oneByOne(s, signings);
    const got = signFreeAgentsInBulk(s, signings, PRO);
    expect(got.state).toEqual(want.state);
    expect(got.refused.map((r) => ({ clubId: r.clubId, rule: r.refusal.rule }))).toEqual(want.refused);
    expect(want.refused.map((r) => r.rule)).toEqual(['C5.1.1', 'C5.1.1', 'C5.7.1']);
  });

  it('leaves the state it was given unchanged', () => {
    const s = base(1, 5);
    const before = structuredClone(s);
    signFreeAgentsInBulk(s, [{ clubId: 1, personIds: [1001, 1002] }], PRO);
    expect(s).toEqual(before);
  });

  it('a college-sized league (130 clubs of 110) signs in well under the old minutes', () => {
    const s = base(130, 110);
    const t0 = performance.now();
    const got = signFreeAgentsInBulk(s, Array.from({ length: 130 }, (_, i) => ({ clubId: i + 1, personIds: Array.from({ length: 85 }, (_, k) => (i + 1) * 1000 + k + 1) })), PRO);
    expect(got.refused).toEqual([]);
    expect(got.state.clubs.reduce((n, c) => n + c.entries.length, 0)).toBe(130 * 85);
    expect(performance.now() - t0).toBeLessThan(20_000);
  });
});
