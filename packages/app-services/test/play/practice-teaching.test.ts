// The user's teaching checks (D7.3.1, E9.1.3 case 2): a drill aimed at a player's true weakest technique
// passes, one aimed at his strengths fails; the practice desk keeps the checks on the record and in the world
// room tally the development pass reads. Player attributes below are set by the test, not football facts.
import { describe, expect, it } from 'vitest';
import { practice as pr } from '@gm/league';
import { turnover } from '@gm/world';
import { assignContextOf, PracticeDesk, STAFF_WEEK, type PracticePlan } from '../../src/play/index.ts';
import { practiceTermOf, userPeriodChecks } from '../../src/play/practice-teaching.ts';
import { newWorld } from '../read-models/career/live-world.ts';
import { PRO_RULES } from '../read-models/practice/fixture.ts';

const ME: pr.PeriodLeader = { staffId: 'me', role: 'position_coach', user: true };

/** A pro team and its quarterbacks, every one weakest in footwork and strongest in hand-offs (test values). */
function setUp() {
  const w = newWorld();
  const team = [...w.rosters.keys()].sort((a, b) => a - b).find((t) => (w.rosters.get(t) ?? []).some((id) => w.people.get(id)?.playing?.position === 'QB'))!;
  const qbs = (w.rosters.get(team) ?? []).filter((id) => w.people.get(id)?.playing?.position === 'QB');
  for (const id of qbs) {
    const p = w.people.get(id)!;
    w.people.set(id, { ...p, playing: { ...p.playing!, attributes: { ...p.playing!.attributes, footwork_and_drop: 5, release_time: 6, ball_security: 99, play_fake_and_ball_handling: 99 } } });
  }
  return { w, team, qbs };
}

const period = (drills: string[], corrections: string[] = []): pr.Period =>
  ({ ...pr.newPeriod(2, 'individual', ME, { minutes: 15, tempo: 'thud', groups: ['QB'], drills }), corrections });

describe('user teaching checks', () => {
  it('passes a drill aimed at a true weakness and fails one aimed at a strength', () => {
    const { w, team, qbs } = setUp();
    const ctx = assignContextOf(w, team);
    const aimed = userPeriodChecks(w, ctx, period(['footwork_qb']));
    expect(aimed.checks).toBe(qbs.length);
    expect(aimed.passed).toBe(qbs.length);
    expect(aimed.rooms.QB).toEqual({ checks: qbs.length, passed: qbs.length });
    const wrong = userPeriodChecks(w, ctx, period(['ball_security']));
    expect(wrong.passed).toBe(0);
  });

  it('makes no checks in a period he does not lead or with no drills', () => {
    const { w, team } = setUp();
    const ctx = assignContextOf(w, team);
    expect(userPeriodChecks(w, ctx, { ...period(['footwork_qb']), leader: { ...ME, user: false } }).checks).toBe(0);
    expect(userPeriodChecks(w, ctx, period([])).checks).toBe(0);
  });

  it('maps his share onto the practice term with the default plan at the middle', () => {
    expect(practiceTermOf(null)).toBeCloseTo(pr.P('user_term_constant'), 12);
    expect(practiceTermOf(0.5)).toBeCloseTo(pr.P('user_term_constant'), 12);
    expect(practiceTermOf(1)).toBeGreaterThan(practiceTermOf(0));
    expect(practiceTermOf(1)).toBeLessThan(pr.P('teaching_term_max'));
  });

  it('keeps the checks on the practice record and in the world room tally', () => {
    const { w, team, qbs } = setUp();
    const desk = new PracticeDesk(() => 'pro', () => PRO_RULES);
    const periods = STAFF_WEEK.periods.map((p) => (p.type === 'individual' ? { ...period(['footwork_qb']), number: p.number } : p));
    const plan: PracticePlan = { practice: { id: 'mine', blockId: 'b', blockMinutes: 120, day: 250, pads: 'shells', periods, environment: pr.NO_ENVIRONMENT, headCoachPresent: true }, scripts: {} };
    const rec = desk.runBlock(w, team, plan, 0, 'user');
    expect(rec.teaching).toEqual({ checks: qbs.length, passed: qbs.length });
    expect(turnover.userRoomShare(w, 'QB')).toBe(1);
  });
});
