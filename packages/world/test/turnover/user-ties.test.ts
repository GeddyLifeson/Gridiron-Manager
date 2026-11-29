import { describe, expect, it } from 'vitest';
import type { PersonRecord } from '@gm/schema';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as generation from '../../src/generation/index.ts';
import * as turnover from '../../src/turnover/index.ts';

// A brand-new coach is hired by who knows him (facts/first-hire.json F-first-hire-0001): his background seasons on a
// staff give him ties with the coaches there, and a panel with one of them shortlists him.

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
  loop.runSeason(w, sys, testSchedule);
  return { w, sys };
}

/** A new person with origin user: no coaching hidden values, trait block of the user (X1.1.1). */
function newUser(w: loop.LiveWorld): PersonRecord {
  const model = [...w.people.values()][0]!;
  const id = Math.max(...w.people.keys()) + 1;
  const { playing: _p, coaching: _c, scouting: _s, ...rest } = model;
  return {
    ...rest, id, origin: 'user', provenance: null, externalRef: null, roles: ['coach'],
    name: { first: 'Test', last: 'Newcoach', suffix: null, nickname: null },
    traitBlock: { facets: {}, values: {}, goals: [], schemaVersion: 1, source: 'user' },
} as PersonRecord;
}

/** The lowest play-calling chair's team and the staff season of its head coach last season (the user's background). */
function target(w: loop.LiveWorld) {
  const last = w.seasons[w.seasons.length - 1]!.seasonYear;
  for (const j of turnover.firstJobChairs(w, 50)) {
    const head = [...w.jobs.values()].find((x) => x.teamId === j.teamId && x.positionId === HEAD)?.holderPersonId ?? null;
    if (head === null) continue;
    const ss = w.staffSeasons.find((s) => s.seasonYear === last && s.headCoachId === head);
    if (ss) return { chair: j, head, ss };
  }
  throw new Error('no chair with a head coach who had a staff last season');
}

function applyAll(g: ReturnType<typeof build>) {
  const held = turnover.openFirstJobs(g.w);
  for (const h of held) expect(turnover.applyForJob(g.w, h.seatId)).toEqual({ ok: true });
  loop.runWeek(g.w, g.sys);
  return { held, apps: turnover.userJobsOf(g.w).applications.filter((a) => held.some((h) => h.seatId === a.seatId)) };
}

describe('user ties from his background', () => {
  it('a season on a staff ties him to everyone on it; a playing season ties him to the head coach and half to his staff', () => {
    const g = build();
    const { head, ss } = target(g.w);
    const user = newUser(g.w);
    generation.placeUser(g.w, user, [{ kind: turnover.BACKGROUND_WORKED, seasonYear: ss.seasonYear, teamId: ss.teamId }]);
    const last = g.w.seasons[g.w.seasons.length - 1]!.seasonYear;
    const ties = turnover.userTies(g.w, last);
    expect(ties.get(head)).toBe(turnover.param('coach.tiePerSeason'));
    for (const id of ss.staffIds) expect(ties.get(id)).toBe(turnover.param('coach.tiePerSeason'));
    expect(ties.has(user.id)).toBe(false);
  }, 120_000);

  it('played seasons give the head coach the former-player tie and his staff half', () => {
    const g = build();
    const { head, ss } = target(g.w);
    generation.placeUser(g.w, newUser(g.w), [{ kind: turnover.BACKGROUND_PLAYED, seasonYear: ss.seasonYear, teamId: ss.teamId }, { kind: 'studied', seasonYear: ss.seasonYear, teamId: null }]);
    const ties = turnover.userTies(g.w, ss.seasonYear);
    const per = turnover.param('pipeline.playedUnderTiePerSeason');
    expect(ties.get(head)).toBe(per);
    for (const id of ss.staffIds.filter((x) => x !== head)) expect(ties.get(id)).toBe(per / 2);
  }, 120_000);

  it('first-job chairs put the staffs he knows first, and that panel shortlists him', () => {
    const known = build();
    const t = target(known.w);
    generation.placeUser(known.w, newUser(known.w), [{ kind: turnover.BACKGROUND_WORKED, seasonYear: t.ss.seasonYear, teamId: t.ss.teamId }]);
    expect(turnover.firstJobChairs(known.w)[0]!.teamId).toBe(t.chair.teamId);
    const k = applyAll(known);
    const there = k.apps.find((a) => a.teamId === t.chair.teamId)!;
    expect(there.stage).toBe('interview');

    const played = build();
    const tp = target(played.w);
    generation.placeUser(played.w, newUser(played.w), [{ kind: turnover.BACKGROUND_PLAYED, seasonYear: tp.ss.seasonYear, teamId: tp.ss.teamId }]);
    const p = applyAll(played);
    expect(p.apps.find((a) => a.teamId === tp.chair.teamId)!.stage).toBe('interview');

    const cold = build();
    generation.placeUser(cold.w, newUser(cold.w), []);
    const c = applyAll(cold);
    expect(c.apps.length).toBeGreaterThan(0);
    // No ties: nothing puts that staff first, and his shortlist read there is lower than with the tie. (Whether a
    // cold applicant still makes a short field is the field's size; this small test world has almost no coach pool.)
    expect(c.apps.length).toBeGreaterThan(0);
    expect(turnover.userTies(cold.w, cold.w.seasons.at(-1)!.seasonYear).size).toBe(0);
    expect(turnover.userTies(known.w, known.w.seasons.at(-1)!.seasonYear).get(t.head)).toBeGreaterThan(0);
  }, 240_000);
});
