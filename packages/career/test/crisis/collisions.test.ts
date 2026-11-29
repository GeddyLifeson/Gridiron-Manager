// Decisions without an answer key (plans/head-coach-nuance.md item 7): collisions come from live state, not a
// script; no fixed choice wins across seeds; the coach who chooses in line with his own stated standards and
// promises comes out ahead over a career, because the room carries what he asks in proportion to its trust.
import { describe, expect, it } from 'vitest';
import { collisionShortTerm, consistentOption, findCollisions, judgeCollision, type Collision, type CollisionState } from '../../src/crisis/index.ts';
import { stream } from '../gameday/fixtures.ts';

const STANDARDS = ['rules_same_for_everyone', 'best_player_plays', 'tell_you_first', 'nobody_plays_hurt'];

const empty = (week: number, stated: string[] = []): CollisionState => ({
  week, teamId: 1, ownerId: 2, stated, bigGame: false, ruleBreaks: [], staffNeeds: [], complaints: [], ownerAsks: [], prepDays: [2, 3, 4], promiseConflicts: [],
});

/** A week of live state drawn from a seed: each ingredient appears independently, so collisions are emergent. */
function liveWeek(week: number, stated: string[], rng: () => number): CollisionState {
  return {
    ...empty(week, stated),
    bigGame: rng() < 0.3,
    ruleBreaks: rng() < 0.25 ? [{ caseId: week * 10, playerId: 50, star: rng() < 0.5 }] : [],
    staffNeeds: rng() < 0.3 ? [{ staffId: 7, need: 'autonomy', weight: 0.5 + 0.5 * rng() }] : [],
    complaints: rng() < 0.3 ? [{ playerId: 60, aboutStaffId: 7 }] : [],
    ownerAsks: rng() < 0.4 ? [{ askId: week, day: Math.floor(rng() * 7), hours: 3 }] : [],
    promiseConflicts: rng() < 0.15 ? [{ promiseId: week, promisedId: 70, betterId: 71 }] : [],
  };
}

type Policy = (c: Collision) => string;
const firstOption: Policy = (c) => c.options[0]!.id;
const secondOption: Policy = (c) => c.options[1]!.id;
const hedge: Policy = (c) => c.options[2]!.id;
const mood = stream(42);
const byMood: Policy = (c) => c.options[Math.floor(mood() * 3)]!.id;
const consistent: Policy = (c) => consistentOption(c) ?? c.options[0]!.id;

/** A five-season career: the room's trust moves with consistency and scales how much of each result he keeps. */
function career(policy: Policy, seed: number): number {
  const rng = stream(seed);
  const stated = STANDARDS.filter(() => rng() < 0.5);
  let trust = 50;
  let total = 0;
  for (let week = 0; week < 5 * 20; week++) {
    const s = liveWeek(week, stated, rng);
    for (const c of findCollisions(s)) {
      const o = policy(c);
      total += collisionShortTerm(c, o, rng) * (0.5 + trust / 100);
      trust = Math.max(0, Math.min(100, trust + 3 * judgeCollision(c, o).consistency));
    }
  }
  return total;
}

describe('decisions without an answer key', () => {
  it('raises a collision only when two pulls meet in the same week', () => {
    expect(findCollisions({ ...empty(1), ruleBreaks: [{ caseId: 1, playerId: 5, star: true }] })).toHaveLength(0);
    expect(findCollisions({ ...empty(1), bigGame: true, ruleBreaks: [{ caseId: 1, playerId: 5, star: true }] })).toHaveLength(1);
    expect(findCollisions({ ...empty(1), bigGame: true, ruleBreaks: [{ caseId: 1, playerId: 5, star: false }] })).toHaveLength(0);
    expect(findCollisions({ ...empty(1), staffNeeds: [{ staffId: 7, need: 'autonomy', weight: 1 }] })).toHaveLength(0);
    expect(findCollisions({ ...empty(1), staffNeeds: [{ staffId: 7, need: 'autonomy', weight: 1 }], complaints: [{ playerId: 3, aboutStaffId: 7 }] })[0]!.shape).toBe('control_vs_complaint');
    expect(findCollisions({ ...empty(1), ownerAsks: [{ askId: 1, day: 6, hours: 2 }] })).toHaveLength(0);
    expect(findCollisions({ ...empty(1), ownerAsks: [{ askId: 1, day: 3, hours: 2 }] })[0]!.shape).toBe('owner_ask_on_prep_day');
    for (const c of findCollisions({ ...empty(1), promiseConflicts: [{ promiseId: 4, promisedId: 1, betterId: 2 }] })) expect(c.noModel).toBe(true);
  });

  it('judges only against what he said and promised himself', () => {
    const state = { ...empty(1, ['rules_same_for_everyone']), bigGame: true, ruleBreaks: [{ caseId: 9, playerId: 5, star: true }] };
    const [c] = findCollisions(state);
    expect(judgeCollision(c!, 'play').brokenCommitments).toEqual(['rules_same_for_everyone']);
    expect(judgeCollision(c!, 'sit').consistency).toBe(1);
    expect(consistentOption(c!)).toBe('sit');
    const [unstated] = findCollisions({ ...state, stated: [] });
    expect(judgeCollision(unstated!, 'play').consistency).toBe(0);
    expect(consistentOption(unstated!)).toBeNull();
    const [p] = findCollisions({ ...empty(1), promiseConflicts: [{ promiseId: 4, promisedId: 1, betterId: 2 }] });
    expect(judgeCollision(p!, 'play_best').brokenPromises).toEqual([4]);
  });

  it('no fixed choice wins across seeds: each side of a collision is the better week in a real share of cases', () => {
    const wins = new Map<string, { first: number; n: number }>();
    for (let seed = 0; seed < 2000; seed++) {
      const rng = stream(500 + seed);
      for (const c of findCollisions(liveWeek(seed, [], rng))) {
        const d = seed * 7919;
        const a = collisionShortTerm(c, c.options[0]!.id, stream(d));
        const b = collisionShortTerm(c, c.options[1]!.id, stream(d + 1));
        const w = wins.get(c.shape) ?? { first: 0, n: 0 };
        wins.set(c.shape, { first: w.first + (a > b ? 1 : 0), n: w.n + 1 });
      }
    }
    expect(wins.size).toBe(4);
    for (const [, w] of wins) {
      expect(w.n).toBeGreaterThan(20);
      expect(w.first / w.n).toBeGreaterThan(0.25);
      expect(w.first / w.n).toBeLessThan(0.75);
    }
  });

  it('over a career, choosing in line with his own stated standards and promises comes out ahead', () => {
    const seeds = 200;
    const mean = (p: Policy) => { let t = 0; for (let s = 0; s < seeds; s++) t += career(p, 1000 + s); return t / seeds; };
    const c = mean(consistent);
    // "Always sit the star, always keep the promise" happens to match every standard in this catalogue, so it can
    // tie the consistent coach; every other fixed habit, and a coach who decides by mood, falls behind.
    expect(c).toBeGreaterThanOrEqual(mean(firstOption));
    expect(c).toBeGreaterThan(mean(secondOption));
    expect(c).toBeGreaterThan(mean(byMood));
    expect(c).toBeGreaterThan(mean(hedge));
  });
});
