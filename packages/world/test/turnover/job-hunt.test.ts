import { describe, expect, it } from 'vitest';
import { interviews, positions } from '@gm/career';
import type { PersonRecord } from '@gm/schema';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as generation from '../../src/generation/index.ts';
import * as turnover from '../../src/turnover/index.ts';

// His first-job hunt before his first season (S2, S6; Marlon 2026-11-29: hired on real fit): the user-jobs part of
// the coach cycle runs between weekly passes with the calendar standing still, and only an offer he accepts seats him.

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);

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
  return { w, sys, binding };
}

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

/** A season he worked on the staff of the lowest play-calling chair's head coach (a tie, F-first-hire-0001). */
function lastStaff(w: loop.LiveWorld): { seasonYear: number; teamId: number } {
  const last = w.seasons[w.seasons.length - 1]!.seasonYear;
  for (const j of turnover.firstJobChairs(w, 50)) {
    const ss = w.staffSeasons.find((s) => s.seasonYear === last && s.teamId === j.teamId && s.headCoachId !== null);
    if (ss) return { seasonYear: ss.seasonYear, teamId: ss.teamId };
  }
  throw new Error('no chair with a staff last season');
}

/** Applies for every held chair, then turns the hiring winter until no application is live; accepts the first offer. */
function hunt(g: ReturnType<typeof build>, known = true) {
  const user = newUser(g.w);
  generation.placeUser(g.w, user, known ? [{ kind: turnover.BACKGROUND_WORKED, ...lastStaff(g.w) }] : []);
  const held = turnover.openFirstJobs(g.w);
  for (const h of held) expect(turnover.applyForJob(g.w, h.seatId)).toEqual({ ok: true });
  const week = g.w.week, date = g.w.date;
  const stages: string[][] = [];
  for (let i = 0; i < 20; i++) {
    turnover.runJobHuntPass(g.w, g.binding);
    const apps = turnover.userJobsOf(g.w).applications;
    stages.push(apps.map((a) => a.stage));
    for (const a of apps) {
      // Full marks on the graded work; view answers as the panel's lead sees football (fit, never "right" answers).
      if (a.stage === 'interview' && a.opening) {
        const lead = turnover.coachViews(g.w, a.panel[0]!);
        const answers = lead ? interviews.answerAll(interviews.QUESTIONS.filter((q) => a.slate.includes(q.id)), lead) : {};
        const practical = Object.fromEntries(interviews.PRACTICAL_TASKS[a.opening.group].map((t) => [t.id, 1]));
        expect(turnover.submitInterview(g.w, a.seatId, answers, practical)).toEqual({ ok: true });
      }
    }
    const offer = apps.find((a) => a.stage === 'offered');
    if (offer) turnover.answerJobOffer(g.w, offer.seatId, true);
    if (apps.every((a) => a.stage === 'closed' || a.stage === 'not_shortlisted' || a.stage === 'not_offered' || a.stage === 'denied')) break;
  }
  const job = [...g.w.jobs.values()].find((j) => j.holderPersonId === user.id) ?? null;
  return { user, held, week, date, stages, job };
}

describe('the first-job hunt', () => {
  it('runs between weekly passes: the calendar stands still, panels answer, an accepted offer seats him in a first-job chair', () => {
    const g = build();
    const r = hunt(g);
    expect(g.w.week).toBe(r.week);
    expect(g.w.date).toEqual(r.date);
    // Every application left the applied stage on the first turn (shortlisted or not).
    expect(r.stages[0]!.every((s) => s !== 'applied')).toBe(true);
    // With a tie to one staff and full marks he is offered a chair; taking it withdraws him from the other searches.
    expect(r.job).not.toBeNull();
    expect([...g.w.jobs.values()].filter((j) => j.holderPersonId === r.user.id).length).toBe(1);
    if (r.job) {
      expect(r.held.some((h) => h.seatId === r.job!.id)).toBe(true);
      expect(positions.CATALOGUE.position(r.job.positionId).cascadeKind).toBe(turnover.FIRST_JOB_KIND);
    } else {
      // No offer: every application ended, and the chairs filled or wait for the next chairs up the list.
      expect(turnover.userJobsOf(g.w).applications.every((a) => a.stage !== 'interview' && a.stage !== 'offered')).toBe(true);
    }
  }, 240_000);

  it('is deterministic and folds into the pass hash', () => {
    const a = build(), b = build();
    const ra = hunt(a), rb = hunt(b);
    expect(ra.stages).toEqual(rb.stages);
    expect(a.w.passHash).toBe(b.w.passHash);
    expect(loop.worldHash(a.w)).toBe(loop.worldHash(b.w));
  }, 480_000);

  it('a dry hunt opens the next chairs up the list, never the ones he tried', () => {
    const g = build();
    generation.placeUser(g.w, newUser(g.w), []);
    const first = turnover.openFirstJobs(g.w);
    const tried = new Set(first.map((h) => h.seatId));
    const next = turnover.firstJobChairs(g.w, turnover.FIRST_JOB_MIN_CHAIRS, tried);
    expect(next.length).toBeGreaterThan(0);
    expect(next.some((j) => tried.has(j.id))).toBe(false);
  }, 240_000);
});
