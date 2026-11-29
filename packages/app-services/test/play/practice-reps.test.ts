// Practice reps reach development (D7.2.1, D7.7.1): each practice block's technique exposures are credited per
// player and attribute into the world's season ledger, and the development pass uses that ledger for the seat
// team's in-season window. The staff's standard week is the calibration point: its credit, scaled by
// `reps.practiceCreditScale`, gives the default in-season practice part.
import { describe, expect, it } from 'vitest';
import { development, practice as pr } from '@gm/league';
import { loop, turnover } from '@gm/world';
import { assignContextOf, PracticeDesk, STAFF_WEEK, type PracticePlan } from '../../src/play/index.ts';
import { activityOf, exposureAttributes, practiceCredits } from '../../src/play/practice-reps.ts';
import { newWorld } from '../read-models/career/live-world.ts';
import { PRO_RULES } from '../read-models/practice/fixture.ts';

const n = development.devNumbers();
const ME: pr.PeriodLeader = { staffId: 'me', role: 'position_coach', user: true };

function seatTeam(w: loop.LiveWorld): number {
  return [...w.rosters.keys()].sort((a, b) => a - b).find((t) => (w.rosters.get(t) ?? []).some((id) => w.people.get(id)?.playing?.position === 'QB'))!;
}

/** Mean in-season weekly reps per worked attribute: first-unit players as starters, the rest as backups. */
function meanWeekly(w: loop.LiveWorld, team: number, role: development.Role): number {
  const l = turnover.practiceLedgerOf(w)!;
  const vals: number[] = [];
  for (const ids of Object.values(assignContextOf(w, team).depth)) ids.forEach((id, i) => {
    if ((i === 0) !== (role === 'starter')) return;
    const pos = w.people.get(Number(id))!.playing!.position;
    const e = l.players[id] ?? { weeks: 1, lastWeek: 0, reps: {} };
    const r = turnover.inSeasonWeeklyReps(n, pos, role, e);
    for (const a of development.WORKED[development.familyOf(pos)]) vals.push(r[a] ?? 0);
  });
  return vals.reduce((s, v) => s + v, 0) / vals.length;
}

describe('practice reps reach development', () => {
  it('maps periods to D7.2.1 activities and drills to the attributes the player works', () => {
    const ind = pr.newPeriod(2, 'individual', ME, { minutes: 15, tempo: 'thud', groups: ['QB'], drills: ['footwork_qb'] });
    expect(activityOf(ind, false)).toBe('individual');
    expect(activityOf(pr.newPeriod(3, 'seven_on_seven', ME, { minutes: 10, tempo: 'jog', groups: ['offense'] }), false)).toBe('sevenOnSeven');
    expect(activityOf(pr.newPeriod(3, 'one_on_one_rush', ME, { minutes: 10, tempo: 'thud', groups: ['offense'] }), false)).toBe('competitive');
    expect(activityOf(pr.newPeriod(3, 'inside_run', ME, { minutes: 10, tempo: 'walk', groups: ['offense'] }), false)).toBe('walkThrough');
    expect(activityOf(pr.newPeriod(3, 'inside_run', ME, { minutes: 10, tempo: 'thud', groups: ['offense'] }), true)).toBe('scoutTeam');
    expect(exposureAttributes('QB', ['throwing_footwork']).sort()).toEqual(['footwork_and_drop', 'release_time']);
    expect(exposureAttributes('WR', ['pass_rush'])).toEqual([]);
    expect(exposureAttributes('QB', ['team_scout'])).toEqual([...development.WORKED[development.familyOf('QB')]]);
  });

  it('a practice week writes the ledger, so the world changes (PR 428 probe practice.world)', () => {
    const w = newWorld();
    const team = seatTeam(w);
    const before = loop.worldHash(w);
    new PracticeDesk(() => 'pro', () => PRO_RULES).runWeek(w, team);
    expect(loop.worldHash(w)).not.toBe(before);
    const l = turnover.practiceLedgerOf(w)!;
    expect(l.teamId).toBe(team);
    expect(Object.keys(l.players).length).toBeGreaterThan(20);
  });

  it('counts weeks per player, not blocks', () => {
    const w = newWorld();
    const team = seatTeam(w);
    const desk = new PracticeDesk(() => 'pro', () => PRO_RULES);
    const plan = desk.staffPlan(250, w.date.seasonYear, w.week);
    desk.runBlock(w, team, plan, 0, 'staff');
    desk.runBlock(w, team, plan, 1, 'staff');
    const e = Object.values(turnover.practiceLedgerOf(w)!.players)[0]!;
    expect(e.weeks).toBe(1);
  });

  it('calibration: the staff week gives about the default in-season reps for starters and backups', () => {
    const w = newWorld();
    const team = seatTeam(w);
    new PracticeDesk(() => 'pro', () => PRO_RULES).runWeek(w, team);
    for (const role of ['starter', 'backup'] as const) {
      const def = development.num(n, `reps.default.inSeason.${role}`);
      const got = meanWeekly(w, team, role);
      console.log(`[practice-reps] staff week ${role} mean weekly reps ${got.toFixed(2)} vs default ${def}`);
      expect(Math.abs(got / def - 1)).toBeLessThan(0.1);
    }
  });

  it('drilling an attribute every week raises its in-season reps above the staff week', () => {
    const w1 = newWorld(), w2 = newWorld();
    const team = seatTeam(w1);
    new PracticeDesk(() => 'pro', () => PRO_RULES).runWeek(w1, team);
    const desk = new PracticeDesk(() => 'pro', () => PRO_RULES);
    const periods = STAFF_WEEK.periods.map((p) => (p.type === 'individual' ? { ...pr.newPeriod(p.number, 'individual', ME, { minutes: 15, tempo: 'thud', groups: ['QB'], drills: ['footwork_qb'] }) } : p));
    const plan: PracticePlan = { practice: { id: 'mine', blockId: 'b', blockMinutes: 120, day: 250, pads: 'shells', periods, environment: pr.NO_ENVIRONMENT, headCoachPresent: true }, scripts: {} };
    desk.runBlock(w2, team, plan, 0, 'user');
    const qb = (w1.rosters.get(team) ?? []).find((id) => w1.people.get(id)?.playing?.position === 'QB')!;
    const r1 = turnover.inSeasonWeeklyReps(n, 'QB', 'starter', turnover.practiceLedgerOf(w1)!.players[String(qb)]!);
    const r2 = turnover.inSeasonWeeklyReps(n, 'QB', 'starter', turnover.practiceLedgerOf(w2)!.players[String(qb)]!);
    expect(r2.footwork_and_drop!).toBeGreaterThan(r1.footwork_and_drop!);
  });

  it('practiceCredits skips players with no known position', () => {
    const per = pr.newPeriod(1, 'individual', ME, { minutes: 10, tempo: 'thud', groups: ['QB'], drills: ['footwork_qb'] });
    const practice = { id: 'x', blockId: 'b', blockMinutes: 60, day: 1, pads: 'shells', periods: [per], environment: pr.NO_ENVIRONMENT, headCoachPresent: false } as pr.Practice;
    const got = practiceCredits(practice, { technique: [{ personId: '1', techniques: ['throwing_footwork'], period: 1, weight: 1, scout: false }, { personId: '2', techniques: ['throwing_footwork'], period: 1, weight: 1, scout: false }] }, (id) => (id === '1' ? 'QB' : undefined));
    expect([...got.keys()]).toEqual(['1']);
    expect(got.get('1')!.footwork_and_drop).toBeCloseTo(10 * pr.P('individual_reps_per_minute') * development.num(n, 'reps.individual'), 9);
  });
});
