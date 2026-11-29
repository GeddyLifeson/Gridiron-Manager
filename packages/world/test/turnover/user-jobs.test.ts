import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

// The user applies for jobs (E2.3.3, S6.4.1): chairs he can reach are held at the offseason, he applies, is
// shortlisted or not, sits the interview with his own answers and graded work, and is offered or not.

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

/** After one season: the user is a pro assistant; a chair one rung up on another pro team falls open before the offseason. */
function scene() {
  const g = build();
  loop.runSeason(g.w, g.sys, testSchedule);
  const pro = (teamId: number) => turnover.levelOfTeam(g.w, teamId) === 'pro';
  const jobs = [...g.w.jobs.values()].sort((a, b) => a.id - b.id);
  // He coached on the best pro team last season: a record panels notice (E2.3.2).
  const rec = g.w.seasons[g.w.seasons.length - 1]!.records;
  const share = (t: number) => { const r = rec[t]; return r ? r.wins / Math.max(1, r.wins + r.losses + r.ties) : 0; };
  const best = g.w.teams.filter((t) => pro(t.id)).sort((a, b) => share(b.id) - share(a.id) || a.id - b.id)[0]!.id;
  const mine = jobs.find((j) => j.teamId === best && j.positionId !== HEAD && j.holderPersonId !== null && j.rung >= 2 && j.rung <= 4)!;
  g.w.userPersonId = mine.holderPersonId;
  // Every chair at his rung or one up on the other pro teams falls open (a coaching carousel).
  const targets = jobs.filter((j) => pro(j.teamId) && j.teamId !== mine.teamId && j.positionId !== HEAD && j.holderPersonId !== null && (j.rung === mine.rung || j.rung === mine.rung + 1));
  for (const t of targets) g.w.jobs.set(t.id, { ...t, holderPersonId: null, holderSince: null, vacantSince: g.w.date, holding: 'permanent' });
  return { ...g, user: mine.holderPersonId!, mine: mine.id, target: targets[0]!.id, targets: targets.map((t) => t.id) };
}

const appOf = (w: loop.LiveWorld, seatId: number) => turnover.userJobsOf(w).applications.find((a) => a.seatId === seatId);

describe('the user applies for jobs', () => {
  it('holds a chair he can reach at the offseason, and fills it as usual when he does not apply', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    expect(turnover.userJobsOf(s.w).held.map((h) => h.seatId)).toContain(s.target);
    expect(s.w.jobs.get(s.target)!.holderPersonId).toBeNull();
    for (let i = 0; i < turnover.USER_HOLD_PASSES + 1; i++) loop.runWeek(s.w, s.sys);
    expect(turnover.userJobsOf(s.w).held.map((h) => h.seatId)).not.toContain(s.target);
    expect(s.w.jobs.get(s.target)!.holderPersonId).not.toBeNull();
  });

  it('takes his application, shortlists or not, and runs the search with his answers once he submits', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    expect(turnover.applyForJob(s.w, s.target)).toEqual({ ok: true });
    expect(turnover.applyForJob(s.w, s.target).ok).toBe(false);
    for (const t of s.targets.slice(1)) turnover.applyForJob(s.w, t);
    loop.runWeek(s.w, s.sys);
    const apps = turnover.userJobsOf(s.w).applications;
    // L4.2.1: he is under contract, so his club is asked first; only a lateral chair (his own rung) may be refused.
    const myRung = s.w.jobs.get(s.mine)!.rung;
    for (const x of apps) {
      expect(['interview', 'not_shortlisted', 'denied']).toContain(x.stage);
      if (x.stage === 'denied') expect(s.w.jobs.get(x.seatId)!.rung).toBe(myRung);
    }
    const a = apps.find((x) => x.stage === 'interview')!;
    expect(a).toBeDefined();
    s.target = a.seatId;
    expect(a.slate.length).toBeGreaterThan(0);
    expect(a.panel.length).toBeGreaterThan(0);
    const answers = Object.fromEntries(a.slate.map((q) => [q, 'x']));
    expect(turnover.submitInterview(s.w, s.target, answers, { any: 1 })).toEqual({ ok: true });
    loop.runWeek(s.w, s.sys);
    const b = appOf(s.w, s.target) ?? turnover.userJobsOf(s.w).applications.find((x) => x.seatId === s.target)!;
    expect(['offered', 'not_offered']).toContain(b.stage);
    if (b.stage === 'offered') {
      expect(s.w.jobs.get(s.target)!.holderPersonId).toBeNull();
      expect(turnover.answerJobOffer(s.w, s.target, true)).toEqual({ ok: true });
      loop.runWeek(s.w, s.sys);
      expect(s.w.jobs.get(s.target)!.holderPersonId).toBe(s.user);
      expect(s.w.jobs.get(s.mine)!.holderPersonId).not.toBe(s.user);
    } else {
      expect(s.w.jobs.get(s.target)!.holderPersonId).not.toBeNull();
    }
  });

  it('an interview he never hands in goes in as it stands when it falls due', () => {
    const s = scene();
    loop.runWeek(s.w, s.sys);
    turnover.applyForJob(s.w, s.target);
    loop.runWeek(s.w, s.sys);
    if (appOf(s.w, s.target)!.stage !== 'interview') return;
    for (let i = 0; i < turnover.USER_HOLD_PASSES + 1; i++) loop.runWeek(s.w, s.sys);
    const stage = turnover.userJobsOf(s.w).applications.find((x) => x.seatId === s.target)!.stage;
    expect(['offered', 'not_offered', 'closed']).toContain(stage);
  });

  it('replays: the same seed and the same acts give the same world', () => {
    const run = () => {
      const s = scene();
      loop.runWeek(s.w, s.sys);
      turnover.applyForJob(s.w, s.target);
      loop.runWeek(s.w, s.sys);
      const a = appOf(s.w, s.target);
      if (a?.stage === 'interview') turnover.submitInterview(s.w, s.target, {}, {});
      loop.runWeek(s.w, s.sys);
      return loop.worldHash(s.w);
    };
    expect(run()).toBe(run());
  });
});
