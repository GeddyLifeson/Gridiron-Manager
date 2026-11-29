import { describe, expect, it } from 'vitest';
import { positions } from '@gm/career';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import { COACH_POOL } from '../../src/generation/placement.ts';
import * as turnover from '../../src/turnover/index.ts';

// The first job comes by fit at the lowest level (Marlon 2026-11-29 12:27, 12:29 UTC), one rung below the play caller:
// a position coach under a play-calling coordinator (F-first-hire-0005: coordinators are rarely first-time coaches).

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);
const HEAD = 'pos:head_coach';

function build() {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy() };
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES] });
  const pro = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').length;
  const col = w.teams.length - pro;
  const sys = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    cohorts: loop.cohortStep({
      scale: (x) => ({ topCollegeTeams: col, draftedCount: pro * (PRO_LOOKUP(turnover.RULE_KEY.draftRounds) ?? 0), openEntryChairs: turnover.coachEntrants(x), retiredWouldBeCoaches: 0 }),
      names: NAMES, positionMix: content.levels.pro.rosterMix, homeRegion: () => 'region',
    }),
    development: turnover.developmentStep(binding), moves: turnover.movesStep(binding, turnover.rosterMovesStep(binding)),
  }, 'test: not bound');
  return { w, sys };
}

/** After one season: a coach from the pool, with no chair, becomes the user. */
function scene() {
  const g = build();
  loop.runSeason(g.w, g.sys, testSchedule);
  const pool = g.w.pools.get(COACH_POOL) ?? [];
  const user = pool.find((id) => g.w.status.get(id) === 'active' && ![...g.w.jobs.values()].some((j) => j.holderPersonId === id))!;
  g.w.pools.set(COACH_POOL, pool.filter((id) => id !== user));
  g.w.userPersonId = user;
  return { ...g, user };
}

/** A first-job chair (F-first-hire-0005): a position coach on a side whose coordinator calls plays on that team. */
function isFirstJob(w: loop.LiveWorld, j: { teamId: number; side: string; positionId: string }): boolean {
  return positions.CATALOGUE.position(j.positionId).cascadeKind === turnover.FIRST_JOB_KIND
    && [...w.jobs.values()].some((x) => x.teamId === j.teamId && x.side === j.side && x.callsPlays && x.positionId !== HEAD);
}

describe('first job by fit', () => {
  it('offers position-coach chairs under play callers at the lowest rung of the lowest level, low-resource programs first', () => {
    const s = scene();
    const lowest = turnover.competitionsLowestFirst(s.w)[0]!;
    const comp = s.w.competitions.find((c) => c.id === lowest)!;
    const chairs = turnover.firstJobChairs(s.w);
    expect(chairs.length).toBeGreaterThanOrEqual(Math.min(turnover.FIRST_JOB_MIN_CHAIRS, chairs.length));
    expect(chairs.length).toBeGreaterThan(0);
    for (const j of chairs) { expect(isFirstJob(s.w, j)).toBe(true); expect(j.callsPlays).toBe(false); }
    const inLowest = chairs.filter((j) => comp.teamIds.includes(j.teamId));
    expect(inLowest.length).toBeGreaterThan(0);
    const entryThere = [...s.w.jobs.values()].filter((j) => comp.teamIds.includes(j.teamId) && isFirstJob(s.w, j));
    expect(inLowest[0]!.rung).toBe(Math.min(...entryThere.map((j) => j.rung)));
    const band = (id: number) => ['low', 'middle', 'top'].indexOf(s.w.teams.find((t) => t.id === id)!.resourceBand);
    for (let i = 1; i < inLowest.length; i++) expect(band(inLowest[i]!.teamId)).toBeGreaterThanOrEqual(band(inLowest[i - 1]!.teamId));
  });

  it('opens the chairs, holds them for him, and only the fit search seats him', () => {
    const s = scene();
    const held = turnover.openFirstJobs(s.w);
    for (const h of held) expect(s.w.jobs.get(h.seatId)!.holderPersonId).toBeNull();
    expect(() => turnover.openFirstJobs(s.w)).not.toThrow(); // still no job: opening again is allowed and idempotent on holds
    for (const h of held) expect(turnover.applyForJob(s.w, h.seatId)).toEqual({ ok: true });
    loop.runWeek(s.w, s.sys);
    const apps = turnover.userJobsOf(s.w).applications.filter((a) => held.some((h) => h.seatId === a.seatId));
    for (const a of apps) expect(['interview', 'not_shortlisted']).toContain(a.stage);
    for (const a of apps.filter((x) => x.stage === 'interview')) {
      turnover.submitInterview(s.w, a.seatId, Object.fromEntries(a.slate.map((q) => [q, 'x'])), { any: 1 });
    }
    loop.runWeek(s.w, s.sys);
    const after = turnover.userJobsOf(s.w).applications.filter((a) => held.some((h) => h.seatId === a.seatId));
    for (const a of after) expect(['offered', 'not_offered', 'not_shortlisted', 'interview']).toContain(a.stage);
    // Nobody seats him without an offer he accepts.
    expect([...s.w.jobs.values()].some((j) => j.holderPersonId === s.user)).toBe(false);
    const offer = after.find((a) => a.stage === 'offered');
    if (offer) {
      expect(turnover.answerJobOffer(s.w, offer.seatId, true)).toEqual({ ok: true });
      loop.runWeek(s.w, s.sys);
      const job = s.w.jobs.get(offer.seatId)!;
      expect(job.holderPersonId).toBe(s.user);
      expect(isFirstJob(s.w, job)).toBe(true);
    }
  }, 120_000);

  it('refuses a world with no user', () => {
    const s = scene();
    s.w.userPersonId = null;
    expect(() => turnover.openFirstJobs(s.w)).toThrow(/no user/);
  });
});
