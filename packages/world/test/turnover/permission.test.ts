import { describe, expect, it } from 'vitest';
import { COLLEGE_LOOKUP, NAMES, PRO_LOOKUP, loop, setup, testGamePort, testSchedule, trimmed } from '../fixtures.ts';
import * as turnover from '../../src/turnover/index.ts';
import type { JobRecord } from '@gm/schema';

// Permission to interview (C11.6.1, L4.2.1) on the user's applications: pro clubs may not block a head coach
// or promotion interview and may refuse a lateral one; college has no permission system.

const content = trimmed();
const rule: turnover.RuleRead = (lvl, k) => (lvl === 'pro' ? PRO_LOOKUP : COLLEGE_LOOKUP)(k);
const HEAD = 'pos:head_coach';

function build() {
  const binding: turnover.TurnoverBinding = { content, rule, policy: turnover.gmPolicy() };
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: [...turnover.TURNOVER_EVENT_TYPES, ...turnover.COACH_EVENT_TYPES] });
  const sys = loop.systemsFrom({
    games: loop.gamesStep(testSchedule, testGamePort()), leaving: loop.leavingStep(),
    moves: turnover.movesStep(binding, turnover.rosterMovesStep(binding)),
  }, 'test: not bound');
  return { w, sys };
}

const teamsOf = (w: loop.LiveWorld, level: string): number[] => w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === level).map((t) => t.id).sort((a, b) => a - b);
const jobsOn = (w: loop.LiveWorld, team: number): JobRecord[] => [...w.jobs.values()].filter((j) => j.teamId === team).sort((a, b) => a.id - b.id);

/** The user as the holder of an assistant chair at `rung` on the first team of `level`, under contract. */
function userAt(w: loop.LiveWorld, level: string): { user: number; mine: JobRecord } {
  const team = teamsOf(w, level)[0]!;
  const mine = jobsOn(w, team).filter((j) => j.positionId !== HEAD && j.holderPersonId !== null).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]!;
  w.userPersonId = mine.holderPersonId;
  w.staffContractEndYear.set(mine.holderPersonId!, w.date.seasonYear + 1);
  return { user: mine.holderPersonId!, mine };
}

/** Chairs at his rung on every other pro team. */
function lateralChairs(w: loop.LiveWorld, mine: JobRecord): JobRecord[] {
  return teamsOf(w, 'pro').filter((t) => t !== mine.teamId).flatMap((t) => jobsOn(w, t).filter((j) => j.positionId !== HEAD && j.rung === mine.rung));
}

function chairOn(w: loop.LiveWorld, team: number, pick: (j: JobRecord) => boolean): JobRecord {
  return jobsOn(w, team).find(pick)!;
}

describe('permission to interview (L4.2.1)', () => {
  it('pro: head coach and promotion interviews cannot be blocked; lateral ones are refused at the share', () => {
    const { w } = build();
    const { user, mine } = userAt(w, 'pro');
    const other = teamsOf(w, 'pro')[1]!;
    const head = turnover.userPermission(w, user, chairOn(w, other, (j) => j.positionId === HEAD));
    expect(head).toMatchObject({ needed: true, granted: true, kind: 'head_coach' });
    const up = jobsOn(w, other).find((j) => j.positionId !== HEAD && j.rung > mine.rung);
    if (up) expect(turnover.userPermission(w, user, up)).toMatchObject({ needed: true, granted: true, kind: 'promotion' });
    // Lateral chairs: the club may refuse, at user.lateralRefuseShare (0.22, F-coach-exit-0011) on a keyed draw.
    const reads = lateralChairs(w, mine).map((j) => turnover.userPermission(w, user, j));
    expect(reads.length).toBeGreaterThan(5);
    for (const r of reads) expect(r).toMatchObject({ needed: true, kind: 'lateral', ruleText: 'staff.permission.lateral' });
    expect(reads.some((r) => !r.granted)).toBe(true);
    expect(reads.some((r) => r.granted)).toBe(true);
    expect(reads.map((r) => turnover.userPermission(w, user, lateralChairs(w, mine)[reads.indexOf(r)]!).granted)).toEqual(reads.map((r) => r.granted));
  });

  it('no permission is needed on his own club, after his contract ends, or at college', () => {
    const { w } = build();
    const { user, mine } = userAt(w, 'pro');
    const own = chairOn(w, mine.teamId, (j) => j.id !== mine.id && j.positionId !== HEAD);
    expect(turnover.userPermission(w, user, own).needed).toBe(false);
    const lateral = chairOn(w, teamsOf(w, 'pro')[1]!, (j) => j.positionId !== HEAD && j.rung === mine.rung);
    w.staffContractEndYear.set(user, w.date.seasonYear - 1);
    expect(turnover.userPermission(w, user, lateral)).toMatchObject({ needed: false, granted: true });
    const c = userAt(w, 'college');
    const colLateral = chairOn(w, teamsOf(w, 'college')[1]!, (j) => j.positionId !== HEAD && j.rung === c.mine.rung);
    expect(turnover.userPermission(w, c.user, colLateral)).toMatchObject({ needed: false, granted: true });
    expect(turnover.hiringRulesOf('college').permissionRequired).toBe(false);
    expect(turnover.hiringRulesOf('pro').permissionRequired).toBe(true);
  });

  it('a refused request ends the application as denied on the next pass', () => {
    const { w, sys } = build();
    const { user, mine } = userAt(w, 'pro');
    const lateral = lateralChairs(w, mine).find((j) => !turnover.userPermission(w, user, j).granted)!;
    const other = lateral.teamId;
    w.jobs.set(lateral.id, { ...lateral, holderPersonId: null, holderSince: null, vacantSince: w.date });
    w.systemState.set(turnover.USER_JOBS_KEY, { tick: 1, held: [{ seatId: lateral.id, teamId: other, untilTick: 9 }], applications: [] });
    expect(turnover.applyForJob(w, lateral.id)).toEqual({ ok: true });
    loop.runWeek(w, sys);
    const app = turnover.userJobsOf(w).applications.find((a) => a.seatId === lateral.id)!;
    expect(app.stage).toBe('denied');
    expect(app.permission).toEqual({ needed: true, granted: false, ruleText: 'staff.permission.lateral' });
  });
});

describe('head interview staff plan (E2.4.3)', () => {
  it('names coaches for a head chair only, without himself, sorted and unique', () => {
    const { w } = build();
    const { user, mine } = userAt(w, 'pro');
    const other = teamsOf(w, 'pro')[1]!;
    const head = chairOn(w, other, (j) => j.positionId === HEAD);
    w.jobs.set(head.id, { ...head, holderPersonId: null, holderSince: null, vacantSince: w.date });
    const staffChair = chairOn(w, other, (j) => j.positionId !== HEAD && j.rung === mine.rung);
    w.jobs.set(staffChair.id, { ...staffChair, holderPersonId: null, holderSince: null, vacantSince: w.date });
    w.systemState.set(turnover.USER_JOBS_KEY, { tick: 1, held: [{ seatId: head.id, teamId: other, untilTick: 9 }, { seatId: staffChair.id, teamId: other, untilTick: 9 }], applications: [] });
    expect(turnover.applyForJob(w, head.id)).toEqual({ ok: true });
    expect(turnover.applyForJob(w, staffChair.id)).toEqual({ ok: true });
    const people = [...w.people.keys()].filter((id) => id !== user).slice(0, 2);
    expect(turnover.nameStaffPlan(w, head.id, [people[1]!, user, people[0]!, people[1]!])).toEqual({ ok: true });
    expect(turnover.userJobsOf(w).applications.find((a) => a.seatId === head.id)!.staffPlan).toEqual([people[1]!, people[0]!]); // chair order kept, user and repeats dropped
    expect(turnover.nameStaffPlan(w, staffChair.id, people)).toEqual({ ok: false, key: 'apply.no_head_interview' });
  });
});
