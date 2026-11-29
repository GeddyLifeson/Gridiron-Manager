// Staff week from real film (film-truth.ts, work-week.ts): tag rows and tendencies come from the archived plays,
// a perfect breakdown grades 100, the blank form never shows a call, situation fields prefill only from rung 3
// (S3.3.1 rule 1), a task not handed in grades as not done, and AI accuracy follows the K2 evaluation z.
import { describe, it, expect } from 'vitest';
import { ladder } from '../../src/index.ts';

const play = (i: number, o: Partial<ladder.FilmPlay>): ladder.FilmPlay => ({
  ref: `g1:${i}`, gameId: 1, side: 'defense', down: 1, distanceYd: 10, yardsToGoalYd: 60, hash: 'middle', personnel: '11', formation: '2x2',
  motion: null, playKind: 'run', concept: 'run/zone/inside', protection: null, front: 'even/4-3', rushers: 4, coverageFamily: 'cover3/sky',
  pressureDesign: null, yards: 4, success: true, forced: false, lookOnly: false, ...o,
});

const plays: ladder.FilmPlay[] = [
  ...Array.from({ length: 12 }, (_, i) => play(i, { down: 3, distanceYd: 8, rushers: i < 9 ? 5 : 4, coverageFamily: i % 2 ? 'cover1/robber' : 'cover3/sky' })),
  ...Array.from({ length: 10 }, (_, i) => play(100 + i, { down: 1 })),
  play(200, { forced: true }), play(201, { lookOnly: true }),
];
const week: ladder.FilmWeek = { opponentRecent: plays, opponentAll: plays, ownRecent: [], ownLast: [] };
const fallback: ladder.TruthSource = { task: () => ({ kind: 'plan', dutyKind: 'program', options: ['a'] }) };
const duty = (kind: string) => ladder.DUTIES.duties.find((d) => d.kind === kind)!;

describe('film truth', () => {
  it('builds the breakdown from the film the seat studies and grades a perfect one 100', () => {
    const truth = ladder.filmTruth(week, 'offense', fallback, () => []);
    const task = truth.task(duty('tagging'));
    expect(task.kind).toBe('tagging');
    if (task.kind !== 'tagging') return;
    expect(task.rows).toHaveLength(22); // kneels and wiped-out plays are not tagged
    const a: ladder.DutyAssignment = { duty: duty('tagging'), ownership: 'own', source: 'performs', fromBand: null } as ladder.DutyAssignment;
    const p = ladder.gradeProduct(a, task, { kind: 'rows', answers: task.rows, missed: 0 }, null);
    expect(p.truthScore).toBe(100);
    const blank = ladder.gradeProduct(a, task, ladder.notDone(task), null);
    expect(blank.truthScore).toBe(0);
  });

  it('finds the true tendency of each situation with enough plays', () => {
    const t = ladder.tendenciesOf(plays, 'defense');
    const third = t.find((x) => x.key.startsWith('defense:d3_long:'))!;
    expect(third.key).toBe('defense:d3_long:pressure');
    expect(third.share).toBeCloseTo(9 / 12);
    expect(t.find((x) => x.key.startsWith('defense:d1:'))!.share).toBe(1);
  });

  it('holds the answers back and prefills situations only from rung 3', () => {
    const task = ladder.filmTruth(week, 'offense', fallback, () => []).task(duty('tagging'));
    const low = ladder.blankForm(task, 2), high = ladder.blankForm(task, 3);
    if (low.kind !== 'rows' || high.kind !== 'rows') throw new Error('rows');
    expect(Object.values(low.rows[0]!).every((v) => v === null)).toBe(true);
    expect(high.rows[0]!['down']).toBe('3');
    expect(high.rows[0]!['coveragePost']).toBeNull();
    expect(low.choices['coveragePost']).toEqual(['cover1/robber', 'cover3/sky']);
  });

  it('falls back with no film and scales AI accuracy with evaluation', () => {
    const none = ladder.filmTruth({ opponentRecent: [], opponentAll: [], ownRecent: [], ownLast: [] }, 'defense', fallback, () => []);
    expect(none.task(duty('tagging')).kind).toBe('plan');
    expect(ladder.aiAccuracy(0)).toBeCloseTo(0.85);
    expect(ladder.aiAccuracy(2)).toBeGreaterThan(ladder.aiAccuracy(-2));
    expect(ladder.aiAccuracy(-20)).toBe(ladder.param('ai.accuracyMin'));
  });

  it('uses what the user handed in and marks the rest late', () => {
    const late: string[] = [];
    const task = ladder.filmTruth(week, 'offense', fallback, () => []).task(duty('tagging'));
    const w = ladder.deskWorker(new Map([[duty('tagging').id, { kind: 'rows', answers: [], missed: 0 } as ladder.Submission]]), late);
    expect(w.submit(duty('tagging'), task, 'own').kind).toBe('rows');
    const rep = ladder.filmTruth(week, 'offense', fallback, () => []).task(duty('tendency'));
    expect(w.submit(duty('tendency'), rep, 'own')).toEqual({ kind: 'findings', findings: [] });
    expect(late).toEqual([duty('tendency').id]);
  });
});
