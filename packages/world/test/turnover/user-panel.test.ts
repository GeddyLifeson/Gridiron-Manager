import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import { USER_PANEL_PASSES } from '../../src/turnover/coaches.ts';

// The user as a coordinator on an AI head coach's staff leads the panel for chairs below him (Marlon
// 2026-11-26 14:27): he reads the search and recommends one candidate, or leaves it to the head coach, who
// goes ahead without him after USER_PANEL_PASSES passes.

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

/** One season in (and `weeks` weeks into the next), make a pro coordinator (reports to the head coach, has a chair under him) the user, and open that chair. */
function scene(weeks = 0) {
  const g = build();
  loop.runSeason(g.w, g.sys, testSchedule);
  for (let i = 0; i < weeks; i++) loop.runWeek(g.w, g.sys);
  const jobs = [...g.w.jobs.values()];
  const heads = jobs.filter((j) => j.positionId === HEAD && turnover.levelOfTeam(g.w, j.teamId) === 'pro' && j.holderPersonId !== null).sort((a, b) => a.id - b.id);
  for (const head of heads) {
    const coord = jobs.filter((j) => j.reportsToJobId === head.id && j.holderPersonId !== null && jobs.some((x) => x.reportsToJobId === j.id && x.holderPersonId !== null)).sort((a, b) => b.rung - a.rung || a.id - b.id)[0];
    if (!coord) continue;
    const under = jobs.filter((x) => x.reportsToJobId === coord.id && x.holderPersonId !== null).sort((a, b) => a.id - b.id)[0]!;
    g.w.userPersonId = coord.holderPersonId;
    g.w.jobs.set(under.id, { ...under, holderPersonId: null, holderSince: null, vacantSince: g.w.date, holding: 'permanent' });
    return { ...g, teamId: head.teamId, headId: head.holderPersonId!, seat: under.id };
  }
  throw new Error('no coordinator with a chair under him');
}

const rowOf = (w: loop.LiveWorld, seatId: number) => turnover.userStaffOf(w).seats.find((x) => x.seatId === seatId);

describe('the user leads hiring panels below him as a coordinator', () => {
  it('stages the search for the chair under him, with the head coach as the one he can leave it to', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    const row = rowOf(s.w, s.seat)!;
    expect(row.role).toBe('panel');
    expect(row.status).toBe('open');
    expect(row.delegateTo).toBe(s.headId);
    expect(row.outcome.interviewed.length).toBeGreaterThan(0);
    expect(s.w.jobs.get(s.seat)!.holderPersonId).toBeNull();
    // Only chairs whose panel he leads are staged; none of the head coach's other chairs.
    expect(turnover.userStaffOf(s.w).seats.every((x) => x.role === 'panel' && x.teamId === s.teamId)).toBe(true);
  });

  it('the head coach offers to the one he recommends', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    const pick = rowOf(s.w, s.seat)!.outcome.interviewed[0]!.personId;
    expect(turnover.actOnStaffSeat(s.w, s.seat, { kind: 'offer', personId: pick })).toEqual({ ok: true });
    loop.runWeek(s.w, s.sys);
    const row = rowOf(s.w, s.seat)!;
    expect(row.offered).toContain(pick);
    if (row.status === 'filled') expect(s.w.jobs.get(s.seat)!.holderPersonId).toBe(pick);
    else expect(row.declined).toContain(pick);
  });

  it('left alone, the chair goes to the head coach after the wait, and the same acts give the same world', () => {
    const run = () => {
      const s = scene();
      loop.runWeek(s.w, s.sys);
      for (let i = 0; i < USER_PANEL_PASSES; i++) loop.runWeek(s.w, s.sys);
      return { row: rowOf(s.w, s.seat), holder: s.w.jobs.get(s.seat)!.holderPersonId };
    };
    const a = run();
    expect(a.row === undefined || a.row.status === 'delegated').toBe(true);
    expect(a).toEqual(run());
  });

  it('a chair that opens mid-season waits for his pick too, then goes to the head coach after the wait', () => {
    const s = scene(3);
    expect(s.w.results.length).toBeGreaterThan(0);
    loop.runWeek(s.w, s.sys);
    const row = rowOf(s.w, s.seat)!;
    expect(row.role).toBe('panel');
    expect(row.status).toBe('open');
    expect(s.w.jobs.get(s.seat)!.holderPersonId).toBeNull();
    for (let i = 1; i < USER_PANEL_PASSES; i++) loop.runWeek(s.w, s.sys);
    expect(s.w.jobs.get(s.seat)!.holderPersonId).toBeNull();
    loop.runWeek(s.w, s.sys);
    const after = rowOf(s.w, s.seat);
    expect(after === undefined || after.status === 'delegated').toBe(true);
  });
});
