import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

// The user's own staff (Marlon 2026-11-26 14:27): every open chair under him is searched with referrals and
// interviews, and filled only by his offer or by the lead he hands it to.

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

/** One season in, make a pro head coach the user and open two chairs: one reporting to him, one below a coordinator. */
function scene() {
  const g = build();
  loop.runSeason(g.w, g.sys, testSchedule);
  const head = [...g.w.jobs.values()].filter((j) => j.positionId === HEAD && turnover.levelOfTeam(g.w, j.teamId) === 'pro' && j.holderPersonId !== null).sort((a, b) => a.id - b.id)[0]!;
  g.w.userPersonId = head.holderPersonId;
  const staff = [...g.w.jobs.values()].filter((j) => j.teamId === head.teamId && j.id !== head.id && j.holderPersonId !== null);
  const direct = staff.filter((j) => j.reportsToJobId === head.id).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]!;
  const below = staff.filter((j) => j.reportsToJobId !== null && j.reportsToJobId !== head.id && g.w.jobs.get(j.reportsToJobId)?.holderPersonId !== null).sort((a, b) => a.rung - b.rung || a.id - b.id)[0]!;
  for (const j of [direct, below]) g.w.jobs.set(j.id, { ...j, holderPersonId: null, holderSince: null, vacantSince: g.w.date, holding: 'permanent' });
  return { ...g, teamId: head.teamId, direct: direct.id, below: below.id };
}

const rowOf = (w: loop.LiveWorld, seatId: number) => turnover.userStaffOf(w).seats.find((x) => x.seatId === seatId);

describe("the user's own staff hires (referrals, interviews, offers)", () => {
  it('stages a search for each open chair under him and fills nothing on its own', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    for (const id of [s.direct, s.below]) {
      const row = rowOf(s.w, id)!;
      expect(row.status).toBe('open');
      expect(row.outcome.interviewed.length).toBeGreaterThan(0);
      expect(row.outcome.slate.length).toBeGreaterThan(0);
      expect(row.outcome.offered).toEqual([]);
    }
    loop.runWeek(s.w, s.sys);
    expect(s.w.jobs.get(s.direct)!.holderPersonId).toBeNull();
    expect(s.w.jobs.get(s.below)!.holderPersonId).toBeNull();
    // A chair that reports to him cannot be handed off; one below a coordinator can.
    expect(rowOf(s.w, s.direct)!.delegateTo).toBeNull();
    expect(rowOf(s.w, s.below)!.delegateTo).not.toBeNull();
    expect(turnover.actOnStaffSeat(s.w, s.direct, { kind: 'delegate' })).toEqual({ ok: false, key: 'hiring.cannot_delegate' });
  });

  it('fills a chair by his offer when the candidate accepts, and records declines', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    const order = rowOf(s.w, s.direct)!.outcome.interviewed.map((i) => i.personId);
    let hired: number | null = null;
    for (const who of order) {
      expect(turnover.actOnStaffSeat(s.w, s.direct, { kind: 'offer', personId: who })).toEqual({ ok: true });
      expect(turnover.actOnStaffSeat(s.w, s.direct, { kind: 'offer', personId: who }).ok).toBe(false);
      loop.runWeek(s.w, s.sys);
      const row = rowOf(s.w, s.direct)!;
      if (row.status === 'filled') { hired = who; break; }
      expect(row.declined).toContain(who);
    }
    expect(hired).not.toBeNull();
    expect(s.w.jobs.get(s.direct)!.holderPersonId).toBe(hired);
    expect(rowOf(s.w, s.direct)!.hired).toBe(hired);
  });

  it('hands a chair to the lead below him, who fills it', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    expect(turnover.actOnStaffSeat(s.w, s.below, { kind: 'delegate' })).toEqual({ ok: true });
    loop.runWeek(s.w, s.sys);
    expect(s.w.jobs.get(s.below)!.holderPersonId).not.toBeNull();
    expect(s.w.jobs.get(s.direct)!.holderPersonId).toBeNull();
  });

  it('replays: the same seed and the same acts give the same world', () => {
    const run = () => {
      const s = scene();
      loop.runWeek(s.w, s.sys);
      const who = rowOf(s.w, s.direct)!.outcome.interviewed[0]!.personId;
      turnover.actOnStaffSeat(s.w, s.direct, { kind: 'offer', personId: who });
      turnover.actOnStaffSeat(s.w, s.below, { kind: 'delegate' });
      loop.runWeek(s.w, s.sys);
      return loop.worldHash(s.w);
    };
    expect(run()).toBe(run());
  });
});
