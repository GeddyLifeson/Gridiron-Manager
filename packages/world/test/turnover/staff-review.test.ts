import { deserialize, serialize } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import { COACH_POOL } from '../../src/generation/placement.ts';

// S4.3.2 and S4.5.1 (K6.5.2): each assistant's boss reviews his season's graded staff work at the offseason.
// One season below the boss's standards floor reduces his role; a second under the same boss and he is not
// renewed. The user is reviewed by the same procedure; his reviews and exit go on his job-security record.

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);
const HEAD = 'pos:head_coach';

function build(totals: Map<number, Record<string, { n: number; sum: number }>> | null) {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy(), ...(totals ? { workRecord: (_w, id) => totals.get(id) ?? null } : {}) };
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

let saved: Buffer | null = null;
function season(totals: Map<number, Record<string, { n: number; sum: number }>> | null) {
  if (!saved) { const b = build(null); loop.runSeason(b.w, b.sys, testSchedule); saved = serialize(loop.checkpointData(b.w, 'test')); }
  const g = build(totals);
  loop.restoreCheckpoint(g.w, deserialize(saved) as loop.WorldCheckpoint, 'test');
  return g;
}

/** A position coach on the first pro staff whose boss is not the head coach's own seat holder (a rung-0 to 6 seat). */
function assistantOf(w: loop.LiveWorld) {
  const team = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').sort((a, b) => a.id - b.id)[0]!.id;
  const jobs = [...w.jobs.values()].filter((j) => j.teamId === team);
  const byId = new Map(jobs.map((j) => [j.id, j] as const));
  const job = jobs.filter((j) => j.positionId !== HEAD && j.holderPersonId !== null && j.rung < 7 && turnover.bossJobOf(j, byId) !== null).sort((a, b) => a.id - b.id)[0]!;
  return { team, seat: job.id, person: job.holderPersonId! };
}

/** Adds a season of graded products at one mean grade to a person's running totals. */
function work(totals: Map<number, Record<string, { n: number; sum: number }>>, id: number, mean: number): void {
  const r = totals.get(id) ?? {};
  for (const f of ['breakdown', 'report']) { const x = r[f] ?? { n: 0, sum: 0 }; r[f] = { n: x.n + 20, sum: x.sum + 20 * mean }; }
  totals.set(id, r);
}

/** Plays out the season and runs the next offseason pass. */
function nextOffseason(g: { w: loop.LiveWorld; sys: loop.WorldSystems }): void {
  const weeks = testSchedule.weeksInSeason(g.w);
  while (g.w.week < weeks) loop.runWeek(g.w, g.sys);
  loop.runSeasonPoint(g.w, g.sys, { weeksInSeason: weeks });
  loop.runWeek(g.w, g.sys);
}

describe('boss reviews of assistants (S4.3.2, S4.5.1)', () => {
  it('season areas read only the work graded since the last review', () => {
    expect(turnover.seasonAreas({ a: { n: 30, sum: 1800 }, b: { n: 5, sum: 250 } }, { a: { n: 10, sum: 400 }, b: { n: 5, sum: 250 } })).toEqual({ a: 70 });
    expect(turnover.seasonAreas({ a: { n: 2, sum: 100 } }, undefined)).toEqual({ a: 50 });
  });

  it('one low season reduces his role; a second under the same boss and he is not renewed', () => {
    const totals = new Map<number, Record<string, { n: number; sum: number }>>();
    const g = season(totals);
    const a = assistantOf(g.w);
    g.w.userPersonId = a.person;
    work(totals, a.person, 10);
    loop.runWeek(g.w, g.sys); // the offseason pass holds the reviews
    let rec = turnover.userSecurityOf(g.w);
    expect(rec.reviews).toHaveLength(1);
    expect(rec.reviews![0]).toMatchObject({ teamId: a.team, seatId: a.seat, decision: 'role_reduced' });
    expect(rec.reviews![0]!.overall).toBeLessThan(30);
    expect(g.w.jobs.get(a.seat)!.holderPersonId).toBe(a.person);

    work(totals, a.person, 10);
    nextOffseason(g);
    rec = turnover.userSecurityOf(g.w);
    // SR-5: with every seat above him empty at the review (his bosses fired that offseason) nobody reviews him;
    // under a new boss a low season is a first one.
    const firstBoss = rec.reviews![0]!.bossPersonId;
    if (rec.reviews!.length === 1) { expect([...g.w.jobs.values()].some((j) => j.teamId === a.team && j.holderPersonId === firstBoss)).toBe(false); return; }
    if (rec.reviews![1]!.bossPersonId !== firstBoss) { expect(rec.reviews![1]!.decision).toBe('role_reduced'); return; }
    expect(rec.reviews![1]!.decision).toBe('not_renewed');
    expect([...g.w.jobs.values()].some((j) => j.holderPersonId === a.person)).toBe(false);
    expect(rec.exits.at(-1)).toMatchObject({ kind: 'fired', teamId: a.team, seatId: a.seat, role: 'assistant', midSeason: false });
    expect(g.w.pools.get(COACH_POOL) ?? []).not.toContain(a.person);
  });

  it('good work is kept; AI assistants with two low seasons are let go to the pool', () => {
    const totals = new Map<number, Record<string, { n: number; sum: number }>>();
    const g = season(totals);
    const a = assistantOf(g.w);
    g.w.userPersonId = a.person;
    work(totals, a.person, 80);
    // Every other assistant on the staff turns in poor work two seasons running.
    const others = [...g.w.jobs.values()].filter((j) => j.teamId === a.team && j.positionId !== HEAD && j.holderPersonId !== null && j.holderPersonId !== a.person).map((j) => j.holderPersonId!);
    for (const id of others) work(totals, id, 5);
    loop.runWeek(g.w, g.sys);
    expect(turnover.userSecurityOf(g.w).reviews![0]!.decision).toBe('kept');
    for (const id of others) work(totals, id, 5);
    nextOffseason(g);
    const pool = new Set(g.w.pools.get(COACH_POOL) ?? []);
    const letGo = others.filter((id) => pool.has(id) && ![...g.w.jobs.values()].some((j) => j.holderPersonId === id));
    expect(letGo.length).toBeGreaterThan(0);
    expect(turnover.userSecurityOf(g.w).exits).toHaveLength(0);
  });

  it('the decision: kept above the floor, reduced on one low season, not renewed on two under one boss', () => {
    const g = season(null);
    const a = assistantOf(g.w);
    const jobs = new Map([...g.w.jobs.values()].filter((j) => j.teamId === a.team).map((j) => [j.id, j] as const));
    const bossJob = turnover.bossJobOf(g.w.jobs.get(a.seat)!, jobs)!;
    const b = turnover.reviewingBoss(g.w, 'pro', bossJob, bossJob.holderPersonId!);
    const draws = { uniform: () => 0.5, normal: () => 0 } as unknown as Parameters<typeof turnover.reviewAssistant>[5];
    expect(turnover.reviewAssistant(b, a.person, { x: 80 }, false, null, draws).decision.kind).toBe('kept');
    expect(turnover.reviewAssistant(b, a.person, { x: 10 }, false, null, draws).decision.kind).toBe('role_reduced');
    expect(turnover.reviewAssistant(b, a.person, { x: 10 }, false, 10, draws).decision).toEqual({ kind: 'not_renewed', reason: 'standards' });
    // A losing season drifts every area down by the blame factor at stranger trust (S4.3.2).
    expect(turnover.reviewAssistant(b, a.person, { x: 60 }, true, null, draws).overall).toBeLessThan(60);
  });

  it('SR-6: each job is judged against its own standard, so the low end of every job sits alike', () => {
    // Two jobs on different marks: one graded near the boss's neutral 60 with a narrow spread, one near 85.
    const plan = [56, 58, 60, 62, 64].map((x, i) => ({ teamId: i, job: 'pos:plan', areas: { plan_slice: x } }));
    const tag = [79, 82, 85, 88, 91].map((x, i) => ({ teamId: i, job: 'pos:tag', areas: { film_tagging: x } }));
    const std = turnover.jobStandard([...plan, ...tag]);
    // The worst of each job gets the same mark, and so does the middle.
    expect(std.overall('pos:plan', 56)).toBeCloseTo(std.overall('pos:tag', 79), 6);
    expect(std.overall('pos:plan', 60)).toBeCloseTo(std.overall('pos:tag', 85), 6);
    expect(std.area('plan_slice', 64)).toBeCloseTo(std.area('film_tagging', 91), 6);
    // The middle lands on the pooled mean of every overall.
    expect(std.overall('pos:plan', 60)).toBeCloseTo((56 + 58 + 60 + 62 + 64 + 79 + 82 + 85 + 88 + 91) / 10, 6);
    // A job with fewer holders than STANDARD_MIN_GROUP is taken as graded.
    const small = turnover.jobStandard([...plan, { teamId: 0, job: 'pos:lone', areas: { scout: 40 } }]);
    expect(small.overall('pos:lone', 40)).toBe(40);
    expect(turnover.placed(70, { mean: 60, sd: 0, n: 9, teams: 9 }, { mean: 75, sd: 8, n: 20, teams: 9 })).toBe(70);
    // One staff's own holders are not the competition's norm.
    const oneStaff = turnover.jobStandard([56, 58, 60, 62, 64].map((x) => ({ teamId: 7, job: 'pos:plan', areas: { plan_slice: x } })));
    expect(oneStaff.overall('pos:plan', 56)).toBe(56);
  });

  it('a world with no work record reviews nobody', () => {
    const g = season(null);
    g.w.userPersonId = assistantOf(g.w).person;
    loop.runWeek(g.w, g.sys);
    expect(turnover.userSecurityOf(g.w).reviews ?? []).toHaveLength(0);
    expect(turnover.coachState(g.w).reviewLast).toBeUndefined();
  });
});
