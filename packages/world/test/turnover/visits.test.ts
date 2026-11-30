import { describe, expect, it } from 'vitest';
import { NAMES, loop, setup, trimmed } from '../fixtures.ts';
import { world as worldContent } from '@gm/football-content';
import * as turnover from '../../src/turnover/index.ts';

const content = trimmed();

describe('the part update behind interview evidence (TO-41)', () => {
  const plain = (m0: number, v0: number, y: number, vy: number) => ({ mean: m0 + (v0 / (v0 + vy)) * (y - m0), variance: (v0 * vy) / (v0 + vy) });

  it('is the plain precision update when the part look carries no information', () => {
    const got = turnover.partUpdate(50, 144, 10, 0.1, { value: 60, variance: 100 }, { value: 0, variance: 1e18 });
    const want = plain(50, 144, 60, 100);
    expect(got.mean).toBeCloseTo(want.mean, 6);
    expect(got.variance).toBeCloseTo(want.variance, 6);
  });

  it('narrows the whole value by at most the part it speaks to', () => {
    const base = plain(50, 144, 60, 100);
    const got = turnover.partUpdate(50, 144, 10, 0.1, { value: 60, variance: 100 }, { value: 10, variance: 2 });
    expect(got.variance).toBeLessThan(base.variance);
    // Knowing the part exactly removes at most its own prior share of the variance.
    const exact = turnover.partUpdate(50, 144, 10, 0.1, null, { value: 10, variance: 1e-9 });
    expect(exact.variance).toBeCloseTo(144 * 0.9, 3);
  });

  it('moves the whole value with the part: a sharp mind seen raises the grade, a slow one lowers it', () => {
    const hi = turnover.partUpdate(50, 144, 10, 0.1, { value: 50, variance: 100 }, { value: 13, variance: 2 });
    const lo = turnover.partUpdate(50, 144, 10, 0.1, { value: 50, variance: 100 }, { value: 7, variance: 2 });
    expect(hi.mean).toBeGreaterThan(50);
    expect(lo.mean).toBeLessThan(50);
  });

  it('looks only at mental attributes the position works', () => {
    const looks: turnover.InterviewLook[] = [
      { kind: 'attribute', id: 'football_intelligence', value: 60, variance: 225 },
      { kind: 'attribute', id: 'composure', value: 60, variance: 225 },
      { kind: 'facet', id: 'maturity', value: 60, variance: 225 },
    ];
    const qb = turnover.mentalPart('QB', looks, () => 50)!;
    const k = turnover.mentalPart('K', looks, () => 50)!;
    // QBs work football intelligence but not composure; kickers composure but not football intelligence: one
    // key each, so the part is that one look over n, its share 1/n.
    expect(qb.value).toBeCloseTo(60 * qb.share, 9);
    expect(k.value).toBeCloseTo(60 * k.share, 9);
    expect(k.share).toBeGreaterThan(qb.share);
    expect(turnover.mentalPart('QB', [looks[2]!], () => 50)).toBeNull();
  });
});

describe("AI clubs' facility visits in the world's grades (TO-41)", () => {
  const w = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: turnover.TURNOVER_EVENT_TYPES });
  const pro = w.teams.filter((t) => turnover.levelOfTeam(w, t.id) === 'pro').map((t) => t.id);
  const prospects: number[] = [];
  for (const [teamId, ids] of w.rosters) if (turnover.levelOfTeam(w, teamId) === 'college') prospects.push(...ids);
  const g = turnover.gradeContext(w, turnover.rosteredSet(w), { prospects, circuitTeams: new Set(pro) });
  const plainCtx = turnover.gradeContext(w, turnover.rosteredSet(w));

  it('gives each club a lasting visit habit drawn from the reported table (F-draft-circuit-0015)', () => {
    const counts = pro.map((t) => turnover.clubVisitCount(w, t));
    expect(pro.map((t) => turnover.clubVisitCount(w, t))).toEqual(counts);
    for (const c of counts) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(30); expect(turnover.REPORTED_VISITS_PER_CLUB).toContain(c); }
    expect(new Set(counts).size).toBeGreaterThan(1);
    expect(turnover.REPORTED_VISITS_PER_CLUB.length).toBe(64);
  });

  it("brings in the club's count of non-locals plus every local, each interviewed", () => {
    const cal = turnover.circuitCalendar(w, w.date.seasonYear, prospects);
    const schools = turnover.schoolsOf(cal);
    for (const t of pro) {
      const per = turnover.clubVisitCount(w, t);
      const seen = prospects.filter((id) => g.interview!(t, id) !== null);
      const locals = prospects.filter((id) => turnover.isLocalTo(w, t, id, schools.get(id) ?? null));
      expect(seen.length).toBe(Math.min(per, prospects.length - locals.length) + locals.length);
      for (const id of locals) expect(g.interview!(t, id)).not.toBeNull();
      for (const id of seen.slice(0, 3)) {
        const kinds = new Set(g.interview!(t, id)!.map((l) => l.id));
        // DC-09 lines: board work, bad-play review, the incident.
        for (const k of ['football_intelligence', 'play_recognition', 'composure', 'coachability', 'maturity', 'discipline']) expect(kinds.has(k)).toBe(true);
      }
    }
  });

  it('visits the top of each club\'s own board, and the visit makes the club surer', () => {
    const t = pro[0]!;
    const seen = prospects.filter((id) => g.interview!(t, id) !== null);
    const notSeen = prospects.filter((id) => g.interview!(t, id) === null);
    expect(seen.length).toBeGreaterThan(0);
    expect(notSeen.length).toBeGreaterThan(0);
    const meanVar = (ids: number[]) => ids.reduce((a, id) => a + g.belief(t, id).variance, 0) / ids.length;
    expect(meanVar(seen)).toBeLessThan(meanVar(notSeen));
  });

  it('is deterministic and leaves a context without the draft pool untouched', () => {
    const again = turnover.gradeContext(w, turnover.rosteredSet(w), { prospects, circuitTeams: new Set(pro) });
    for (const id of prospects.slice(0, 50)) expect(again.grade(pro[0]!, id)).toBe(g.grade(pro[0]!, id));
    expect(plainCtx.interview!(pro[0]!, prospects[0]!)).toBeNull();
  });

  it('sees a prospect who grew up in the club metro at its local day, off the 30, with a workout', () => {
    const club = pro.find((t) => turnover.metroOfTeam(w, t) !== null);
    if (club === undefined) throw new Error('no pro club in a metro in the test world');
    const metro = turnover.metroOfTeam(w, club)!;
    const town = Object.keys(worldContent.metroAreas.towns).find((k) => worldContent.metroAreas.towns[k] === metro)!;
    const w2 = loop.createWorld({ setup: setup({}), content, names: NAMES, eventTypes: turnover.TURNOVER_EVENT_TYPES });
    // The prospect the club's board ranks last: no visit would reach him on the 30.
    const base = turnover.gradeContext(w2, turnover.rosteredSet(w2), { prospects, circuitTeams: new Set(pro) });
    const last = [...prospects].sort((a, b) => base.grade(club, a) - base.grade(club, b) || a - b)[0]!;
    expect(base.interview!(club, last)).toBeNull();
    const p = w2.people.get(last)!;
    w2.people.set(last, { ...p, hometown: town });
    const g2 = turnover.gradeContext(w2, turnover.rosteredSet(w2), { prospects, circuitTeams: new Set(pro) });
    expect(g2.interview!(club, last)).not.toBeNull();
    expect(prospects.filter((id) => id !== last && g2.interview!(club, id) !== null).length).toBe(turnover.clubVisitCount(w2, club));
    expect(g2.belief(club, last).variance).toBeLessThan(base.belief(club, last).variance);
  });
});
