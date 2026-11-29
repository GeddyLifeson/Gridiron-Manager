// The position coach as a prospect's second recruiter (fact F-recruiting-area-0002): who he is, and the
// relationship term reading the stronger of his and the main recruiter's edges (no new weight).
import { describe, expect, it } from 'vitest';
import { bumpEdge, generateClass, preferenceScore, secondRecruiterOf, tieOf, trueInterest, POSITION_GROUPS } from '../../src/recruiting/index.ts';
import { circleIds, context, factory, freshState, makePrograms } from './fixtures.ts';

describe('second recruiter', () => {
  const programs = makePrograms(4);
  const p1 = programs[0]!;

  it('is the position coach, unless he is the main recruiter or the head coach, and is absent without a staff chart', () => {
    const { ctx, facts } = context(programs);
    const qbCoach = p1.teamId * 100 + 1 + POSITION_GROUPS.indexOf('QB');
    expect(secondRecruiterOf(ctx, p1.teamId, 'QB', null)).toBe(qbCoach);
    expect(secondRecruiterOf(ctx, p1.teamId, 'QB', qbCoach + 3)).toBe(qbCoach);
    expect(secondRecruiterOf(ctx, p1.teamId, 'QB', qbCoach)).toBeNull();
    facts.positionCoaches = false;
    expect(secondRecruiterOf(ctx, p1.teamId, 'QB', null)).toBeNull();
  });

  it('lets the circle count the stronger of the two coaches it knows', () => {
    const { ctx, facts } = context(programs);
    const state = freshState();
    const hs = generateClass(state, { classYear: 2027, programs: 4, topPrograms: 4, favourites: [], advisersAllowed: true }, factory(), circleIds(), ctx.rng);
    const p = hs[0]!;
    const self = p.circle.find((m) => m.memberId === p.personId)!;
    const t = tieOf(state, p.personId, p1.teamId);
    const second = secondRecruiterOf(ctx, p1.teamId, p.position, null)!;
    t.recruiterId = second === p1.teamId * 100 + 11 ? p1.teamId * 100 + 10 : p1.teamId * 100 + 11;
    bumpEdge(state, t.recruiterId, p.personId, 20, 0);
    bumpEdge(state, second, p.personId, 50, 0);
    const both = preferenceScore(state, ctx, p, p1.teamId, self, 'relationship');
    const interestBoth = trueInterest(state, ctx, p.personId, p1.teamId);
    facts.positionCoaches = false;
    const mainOnly = preferenceScore(state, ctx, p, p1.teamId, self, 'relationship');
    expect(both - mainOnly).toBeCloseTo(0.3, 6);
    expect(trueInterest(state, ctx, p.personId, p1.teamId)).toBeLessThan(interestBoth);
    // The weaker second edge adds nothing: the stronger edge alone counts.
    facts.positionCoaches = true;
    bumpEdge(state, t.recruiterId, p.personId, 40, 0);
    expect(preferenceScore(state, ctx, p, p1.teamId, self, 'relationship')).toBeCloseTo(mainOnly + 0.4, 6);
  });
});
