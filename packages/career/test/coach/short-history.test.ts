// Every ladder start works at any history length (X10 presets 0, 10, 30, 60 and the short worlds the app
// allows). X10 dating rule: written years before the world's first season are plain facts with no edges,
// so mentors sit only on recorded staffs, each for 2 to 6 seasons (E1.2.2), and a span that reaches
// before the records may carry fewer mentors than the E1.6.1 minimum.
import { describe, expect, it } from 'vitest';
import { auditCoach, createCoach, choicesFromPreset, param, PRESETS, validateCreation } from '../../src/coach/index.ts';
import { RULES, YEAR, makeWorld, rng, shortWorld } from './fixture.ts';

const LENGTHS = [0, 1, 2, 6, 8, 12, 20];

describe('ladder starts on short histories', () => {
  for (const n of LENGTHS) {
    it(`every preset is created at history length ${n}, any seed`, () => {
      const W = shortWorld(n);
      for (const p of PRESETS) {
        for (let seed = 1; seed <= 12; seed++) {
          const team = p.level === 'pro' ? 13 : 3;
          const r = createCoach(choicesFromPreset(p, seed, team), W, RULES, rng(seed), 900);
          expect(r.ok, `${p.id} seed ${seed}: ${r.ok ? '' : JSON.stringify(r.problems)}`).toBe(true);
          if (!r.ok) continue;
          expect(auditCoach(r.coach, W, RULES)).toEqual([]);
          for (const m of r.coach.mentors) {
            const ys = r.coach.seats.filter((s) => s.mentorId === m).map((s) => s.seasonYear);
            expect(ys.length).toBeGreaterThanOrEqual(param('seatSeasonsPerMentorMin'));
            expect(ys.length).toBeLessThanOrEqual(param('seatSeasonsPerMentorMax'));
            expect(Math.min(...ys)).toBeGreaterThanOrEqual(YEAR - n);
          }
          // No edge to anyone for a year before the records (X10 dating rule).
          for (const e of r.coach.edges) expect(e.since.seasonYear).toBeGreaterThanOrEqual(YEAR - n);
          if (n === 0) expect(r.coach.mentors).toEqual([]);
        }
      }
    });
  }

  it('a span inside the records still needs its mentors: an empty staff history refuses', () => {
    const W = { ...makeWorld(), headStints: [], firstRecordedSeason: 1990 };
    const head = PRESETS.find((p) => p.start === 'head_coach')!;
    const v = validateCreation(choicesFromPreset(head, 3, head.level === 'pro' ? 13 : 3), W, RULES);
    expect(v.problems.map((x) => x.key)).toContain('coach.create.no_eligible_mentor');
  });

  it('a span that reaches before the records says so instead of refusing', () => {
    const head = PRESETS.find((p) => p.start === 'head_coach')!;
    const v = validateCreation(choicesFromPreset(head, 3, head.level === 'pro' ? 13 : 3), shortWorld(0), RULES);
    expect(v.problems).toEqual([]);
    expect(v.notices.map((x) => x.key)).toContain('coach.create.mentors_before_records');
  });
});
