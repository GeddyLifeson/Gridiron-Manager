import { deserialize, serialize } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { interviews } from '@gm/career';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';

// The user applies for head coach jobs (K8.4.2, E2.4.3): an open head chair he can reach (the same long-list
// rule an AI coach meets) waits for him at the offseason instead of being searched at once. He applies, the
// appointer's list takes him or not, he sits the interview (views judged on fit, board work and game
// management graded), and the search runs with him in the room. Offered, he takes the chair or turns it down.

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

/** One season played once; each scene starts from a copy of it with fresh step handlers. */
let saved: Buffer | null = null;
function season() {
  if (!saved) { const b = build(); loop.runSeason(b.w, b.sys, testSchedule); saved = serialize(loop.checkpointData(b.w, 'test')); }
  const g = build();
  loop.restoreCheckpoint(g.w, deserialize(saved) as loop.WorldCheckpoint, 'test');
  return g;
}

/**
 * The user is a senior assistant (rung 6 and up) on a pro team; the head chair of the worst other pro team
 * falls open. `pick` chooses which senior assistant (by public record order is not readable here, so the
 * shortlist test walks them in turn).
 */
function scene(pick = 0) {
  const g = season();
  const pro = (teamId: number) => turnover.levelOfTeam(g.w, teamId) === 'pro';
  const jobs = [...g.w.jobs.values()].sort((a, b) => a.id - b.id);
  const rec = g.w.seasons[g.w.seasons.length - 1]!.records;
  const share = (t: number) => { const r = rec[t]; return r ? r.wins / Math.max(1, r.wins + r.losses + r.ties) : 0; };
  const ranked = g.w.teams.filter((t) => pro(t.id)).sort((a, b) => share(b.id) - share(a.id) || a.id - b.id);
  const worst = ranked[ranked.length - 1]!.id;
  const seniors = ranked.slice(0, -1).flatMap((t) => jobs.filter((j) => j.teamId === t.id && j.positionId !== HEAD && j.holderPersonId !== null && j.rung >= 6).sort((a, b) => b.rung - a.rung || a.id - b.id));
  const mine = seniors[pick % seniors.length]!;
  g.w.userPersonId = mine.holderPersonId;
  const target = jobs.find((j) => j.teamId === worst && j.positionId === HEAD)!;
  g.w.jobs.set(target.id, { ...target, holderPersonId: null, holderSince: null, vacantSince: g.w.date, holding: 'permanent' });
  return { ...g, user: mine.holderPersonId!, mine: mine.id, mineRung: mine.rung, target: target.id, targetTeam: target.teamId, seniors: seniors.length };
}

/** A scene in which the appointer's list takes him: senior assistants in turn until one is asked in. */
function shortlisted(from = 0) {
  const n = scene().seniors;
  for (let i = from; i < n; i++) {
    const s = scene(i);
    loop.runWeek(s.w, s.sys);
    turnover.applyForJob(s.w, s.target);
    loop.runWeek(s.w, s.sys);
    if (turnover.userJobsOf(s.w).applications.find((a) => a.seatId === s.target)?.stage === 'interview') return { ...s, at: i };
  }
  throw new Error('no senior assistant was shortlisted');
}

/** What the lead interviewer would most like to hear on each question: the answer of a man with his views. */
function fittingAnswers(w: loop.LiveWorld, a: turnover.UserApplication): interviews.Answers {
  const lead = turnover.coachViews(w, a.panel[0]!)!;
  return interviews.answerAll(a.slate.map((q) => interviews.question(q)), lead);
}

/** A scene in which he is offered the chair after a strong interview (fitting answers, full graded work). */
function offered() {
  for (let from = 0; ;) {
    const s = shortlisted(from);
    const a = appOf(s.w, s.target)!;
    turnover.submitInterview(s.w, s.target, fittingAnswers(s.w, a), { board_work: 1, game_management: 1 });
    loop.runWeek(s.w, s.sys);
    if (appOf(s.w, s.target)?.stage === 'offered') return s;
    from = s.at + 1;
  }
}

const appOf = (w: loop.LiveWorld, seatId: number) => turnover.userJobsOf(w).applications.find((a) => a.seatId === seatId);

describe('the user applies for head coach jobs', () => {
  it('holds an open head chair he can reach, and searches it as usual once the hold ends with no application', () => {
    const s = scene();
    expect(s.mineRung).toBeGreaterThanOrEqual(6);
    loop.runWeek(s.w, s.sys);
    expect(turnover.userJobsOf(s.w).held.map((h) => h.seatId)).toContain(s.target);
    expect(s.w.jobs.get(s.target)!.holderPersonId).toBeNull();
    for (let i = 0; i < turnover.USER_HOLD_PASSES + 1; i++) loop.runWeek(s.w, s.sys);
    expect(turnover.userJobsOf(s.w).held.map((h) => h.seatId)).not.toContain(s.target);
    const filled = s.w.jobs.get(s.target)!;
    expect(filled.holderPersonId).not.toBeNull();
    expect(filled.holderPersonId).not.toBe(s.user);
  });

  it('does not hold head chairs for a coach below the long-list floor', () => {
    const g = season();
    const low = [...g.w.jobs.values()].filter((j) => j.positionId !== HEAD && j.holderPersonId !== null && j.rung <= 2).sort((a, b) => a.id - b.id)[0]!;
    g.w.userPersonId = low.holderPersonId;
    const head = [...g.w.jobs.values()].filter((j) => j.positionId === HEAD && j.teamId !== low.teamId).sort((a, b) => a.id - b.id)[0]!;
    g.w.jobs.set(head.id, { ...head, holderPersonId: null, holderSince: null, vacantSince: g.w.date, holding: 'permanent' });
    loop.runWeek(g.w, g.sys);
    expect(turnover.userJobsOf(g.w).held.map((h) => h.seatId)).not.toContain(head.id);
  });

  it('shortlisted, he sits a head coach interview: the appointer and GM ask views, the work is board work and game management', () => {
    const s = shortlisted();
    const a = appOf(s.w, s.target)!;
    expect(a.opening!.group).toBe('head');
    expect(a.panel.length).toBeGreaterThan(0);
    expect(a.slate.length).toBeGreaterThan(0);
    expect(s.w.jobs.get(s.target)!.holderPersonId).toBeNull();
  });

  it('runs the head search with his interview: not offered, the chair is filled by the usual search', () => {
    const s = shortlisted();
    expect(turnover.submitInterview(s.w, s.target, {}, {})).toEqual({ ok: true });
    loop.runWeek(s.w, s.sys);
    const b = turnover.userJobsOf(s.w).applications.find((x) => x.seatId === s.target)!;
    expect(['offered', 'not_offered']).toContain(b.stage);
    if (b.stage === 'not_offered') {
      const who = s.w.jobs.get(s.target)!.holderPersonId;
      expect(who).not.toBeNull();
      expect(who).not.toBe(s.user);
    }
  });

  it('offered after a strong interview, he takes the chair; his staff is his to hire', () => {
    const s = offered();
    expect(s.w.jobs.get(s.target)!.holderPersonId).toBeNull();
    expect(turnover.answerJobOffer(s.w, s.target, true)).toEqual({ ok: true });
    loop.runWeek(s.w, s.sys);
    expect(s.w.jobs.get(s.target)!.holderPersonId).toBe(s.user);
    expect(s.w.jobs.get(s.mine)!.holderPersonId).not.toBe(s.user);
    expect(s.w.jobs.get(s.mine)!.holderPersonId).not.toBeNull();
    loop.runWeek(s.w, s.sys);
    expect(turnover.userStaffOf(s.w).seats.every((x) => x.teamId === s.targetTeam)).toBe(true);
  });

  it('the coaches he named come with him once he takes the chair, each by the follow draw and his club\'s permission', () => {
    for (let from = 0; ;) {
      const s = shortlisted(from);
      const opts = turnover.staffPlanOptions(s.w, s.target)!;
      expect(opts.chairs.length).toBeGreaterThan(0);
      expect(opts.chairs.every((c, i) => i === 0 || opts.chairs[i - 1]!.rung >= c.rung)).toBe(true);
      const named = opts.choices.slice(0, opts.chairs.length).map((c) => c.personId);
      if (named.length === 0) { from = s.at + 1; continue; }
      expect(turnover.nameStaffPlan(s.w, s.target, named)).toEqual({ ok: true });
      expect(appOf(s.w, s.target)!.staffPlan).toEqual(named);
      const a = appOf(s.w, s.target)!;
      turnover.submitInterview(s.w, s.target, fittingAnswers(s.w, a), { board_work: 1, game_management: 1 });
      loop.runWeek(s.w, s.sys);
      if (appOf(s.w, s.target)?.stage !== 'offered') { from = s.at + 1; continue; }
      turnover.answerJobOffer(s.w, s.target, true);
      loop.runWeek(s.w, s.sys);
      const done = turnover.userJobsOf(s.w).applications.find((x) => x.seatId === s.target && x.stage === 'closed')!;
      expect(done.staffHires!.map((h) => h.personId)).toEqual(named);
      for (const h of done.staffHires!) {
        if (h.outcome === 'hired') expect(s.w.jobs.get(h.seatId!)!.holderPersonId).toBe(h.personId);
        if (h.outcome === 'permission_refused') expect(h.ruleText).toBeTruthy();
      }
      return;
    }
  });

  it('turning the offer down sends the chair back to the usual search', () => {
    const s = offered();
    turnover.answerJobOffer(s.w, s.target, false);
    loop.runWeek(s.w, s.sys);
    const who = s.w.jobs.get(s.target)!.holderPersonId;
    expect(who).not.toBeNull();
    expect(who).not.toBe(s.user);
  });

  it('replays: the same seed and the same acts give the same world', () => {
    const run = () => {
      const s = scene();
      loop.runWeek(s.w, s.sys);
      turnover.applyForJob(s.w, s.target);
      loop.runWeek(s.w, s.sys);
      if (appOf(s.w, s.target)?.stage === 'interview') turnover.submitInterview(s.w, s.target, {}, { board_work: 0.8 });
      loop.runWeek(s.w, s.sys);
      return loop.worldHash(s.w);
    };
    expect(run()).toBe(run());
  });
});
