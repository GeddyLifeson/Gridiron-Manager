import { describe, expect, it } from 'vitest';
import { seedFromHex, stream } from '@gm/engine-core';
import { bosses } from '@gm/career';
import type { loop } from '@gm/world';
import { recordOf } from '../../src/relationships/index.ts';
import {
  OWNER_OFFICE_KEY, answerOwnerItem, loggedItems, ownerOfficeOf, ownerOfficeView, ownerRelationship, ownerWeek, respondToOwner, resultsVsExpectation, userHeadChair,
} from '../../src/play/owner-office.ts';

const USER = 1, OWNER = 50, AD = 60, TEAM = 10, OTHER = 11;

interface FakeOpts { readonly owner?: boolean; readonly head?: boolean; readonly involvement?: number }

/** The fields the office reads, nothing more: a live world shell with one seat team and its results. */
function world(o: FakeOpts = {}): loop.LiveWorld {
  const jobs = new Map<number, unknown>([
    [1, { id: 1, teamId: TEAM, positionId: o.head === false ? 'pos:oc' : 'pos:head_coach', rung: 9, holderPersonId: USER }],
    [2, { id: 2, teamId: TEAM, positionId: 'pos:dc', rung: 7, holderPersonId: 30 }],
  ]);
  const w = {
    seed: seedFromHex('00112233aabbccdd'), systemState: new Map(), userPersonId: USER, jobs, week: 4,
    date: { seasonYear: 2030, dayIndex: 40 },
    teams: [{ id: TEAM, ownerPersonId: o.owner === false ? null : OWNER, athleticDirectorPersonId: AD, presidentPersonId: null }, { id: OTHER, ownerPersonId: 70, athleticDirectorPersonId: null, presidentPersonId: null }],
    people: new Map<number, unknown>([[OWNER, { traitBlock: { facets: { patience: 40 } } }], [30, { traitBlock: { facets: {} } }]]),
    rosters: new Map([[TEAM, [100, 101, 102]]]),
    results: [
      { gameId: 1, seasonYear: 2030, week: 1, homeTeamId: TEAM, awayTeamId: OTHER, homePoints: 10, awayPoints: 24, kind: 'regular' },
      { gameId: 2, seasonYear: 2030, week: 2, homeTeamId: OTHER, awayTeamId: TEAM, homePoints: 17, awayPoints: 14, kind: 'regular' },
      { gameId: 3, seasonYear: 2030, week: 3, homeTeamId: TEAM, awayTeamId: OTHER, homePoints: 21, awayPoints: 3, kind: 'regular' },
    ],
  };
  return w as unknown as loop.LiveWorld;
}

/** Advances the shell a week, as the world's pass would. */
function nextWeek(w: loop.LiveWorld): void {
  const m = w as unknown as { week: number; date: { seasonYear: number; dayIndex: number } };
  m.week += 1;
  m.date = { ...m.date, dayIndex: m.date.dayIndex + 7 };
}

describe('owner office in a live career (L5.1.2, L5.1.3, E4.2.2)', () => {
  it('finds the boss above his head chair: the owner, else the athletic director (L5.4.1), else nobody', () => {
    expect(userHeadChair(world())).toEqual({ teamId: TEAM, bossPersonId: OWNER, kind: 'owner' });
    expect(userHeadChair(world({ owner: false }))).toEqual({ teamId: TEAM, bossPersonId: AD, kind: 'athletic_director' });
    const asst = world({ head: false });
    expect(userHeadChair(asst)).toBeNull();
    expect(ownerWeek(asst)).toEqual({ meeting: false, skipped: false, request: false });
    expect(ownerOfficeView(asst)).toBeNull();
  });

  it('reads results against expectation from the season so far and raises only real losses', () => {
    const w = world();
    expect(resultsVsExpectation(w, TEAM)).toBeCloseTo(2 * (1 / 3 - 0.5), 12);
    const items = loggedItems(w, TEAM);
    expect(items.map((i) => i.ref)).toEqual(['loss:1', 'loss:2']);
    expect(items.every((i) => i.kind === 'loss' && !i.outcomeGood && i.interest === 'wins_now')).toBe(true);
  });

  it('holds a meeting on the first week, every raised item a real logged item; answers write on the owner\'s record of him', () => {
    const w = world();
    const r = ownerWeek(w);
    expect(r.meeting).toBe(true);
    const s = ownerOfficeOf(w);
    const refs = new Set(loggedItems(w, TEAM).map((i) => i.ref));
    expect(s.meeting!.items.length).toBeGreaterThanOrEqual(1);
    for (const it of s.meeting!.items) expect(refs.has(it.ref)).toBe(true);
    expect(ownerRelationship(w, OWNER, USER)).toBeNull();
    const first = s.meeting!.items[0]!;
    answerOwnerItem(w, first.id, 'deflect');
    const rec = recordOf(w, OWNER, USER)!;
    expect(rec.trust).toBeLessThan(50); // deflecting a loss costs with him, whatever his involvement
    expect(ownerRelationship(w, OWNER, USER)).toBe(rec.trust);
    expect(() => answerOwnerItem(w, first.id, 'take_responsibility')).toThrow(/already answered/);
    expect(() => answerOwnerItem(w, 999, 'deflect')).toThrow(/not on the agenda/);
    const v = ownerOfficeView(w)!;
    expect(v.meeting!.items.find((i) => i.itemId === first.id)!.answer).toBe('deflect');
    expect(v.standing.length).toBeGreaterThan(0);
  });

  it('an agenda left open when the next meeting falls due is a skipped meeting: the access need goes unmet', () => {
    const w = world();
    ownerWeek(w);
    const cadence = ownerOfficeView(w)!.cadence;
    let skipped = false;
    for (let i = 0; i < (cadence === 'weekly' ? 1 : 4); i++) { nextWeek(w); skipped = ownerWeek(w).skipped || skipped; }
    expect(skipped).toBe(true);
    expect(recordOf(w, OWNER, USER)!.trust).toBeLessThan(50);
    expect(ownerOfficeOf(w).history.some((h) => h.kind === 'skipped')).toBe(true);
  });

  it('requests come with the interest behind them; refusing flatly costs more than complying', () => {
        // An owner fully involved in football (L5.1.3: frequency follows involvement).
    const involved = (): loop.LiveWorld => {
      const w = world();
      const p = bosses.generateProfile(OWNER, 'owner', stream(w.seed, 'test.owner', [OWNER]));
      w.systemState.set(OWNER_OFFICE_KEY, { ...ownerOfficeOf(w), profiles: { [String(OWNER)]: { ...p, weights: { ...p.weights, involvement: 1 } } } });
      return w;
    };
    const runTo = (): loop.LiveWorld | null => {
      const w = involved();
      for (let i = 0; i < 40; i++) { ownerWeek(w); if (ownerOfficeOf(w).request) return w; nextWeek(w); }
      return null;
    };
    const a = runTo()!;
    expect(a).not.toBeNull();
    const b = runTo()!;
    expect(ownerOfficeOf(a).request).toEqual(ownerOfficeOf(b).request); // keyed draws: same world, same request
    expect(ownerOfficeOf(a).history.at(-1)!.because).toMatch(/^interest /);
    const before = recordOf(a, OWNER, USER)?.trust ?? 50;
    respondToOwner(a, 'refuse_flatly');
    respondToOwner(b, 'comply');
    expect(recordOf(a, OWNER, USER)!.trust).toBeLessThan(before);
    expect(recordOf(b, OWNER, USER)!.trust).toBeGreaterThan(recordOf(a, OWNER, USER)!.trust);
    expect(ownerOfficeOf(a).coachRefusals).toBe(1);
    expect(() => respondToOwner(a, 'comply')).toThrow(/no request/);
  });

  it('is deterministic: the same world gives the same office', () => {
    const a = world(), b = world();
    for (let i = 0; i < 6; i++) { ownerWeek(a); ownerWeek(b); nextWeek(a); nextWeek(b); }
    expect(JSON.stringify(ownerOfficeOf(a))).toBe(JSON.stringify(ownerOfficeOf(b)));
  });
});
