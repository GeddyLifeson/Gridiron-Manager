// The chart adviser (I5.1.2, K6.2.2; head-coach-nuance game wiring job A). The chances here are FIXTURE values,
// never rates: they only need to make go, field goal and punt each the best somewhere.
import { describe, expect, it } from 'vitest';
import { DMATH } from '@gm/engine-core';
import { ep, wp, type strength } from '@gm/models';
import { P, analystChances, analystErrorSd, chartAdviser, isLastDownFor, priceView, type AdviserConfig } from '../../src/staff/index.ts';
import { ANALYST, GEOMETRY, RULES, draws, staffer, view } from './fixtures.ts';

const MODEL = wp.loadWpModel(wp.BASELINE_WP_MODEL, ep.loadEpModel(ep.BASELINE_EP_MODEL));
const CHANCES: strength.ChartEstimates = {
  convert: (d) => (d <= 1 ? 0.7 : d <= 3 ? 0.55 : d <= 6 ? 0.42 : 0.3),
  fieldGoal: (ytg) => { const k = ytg + 17; return k > 58 ? 0 : k <= 30 ? 0.97 : 0.97 - (k - 30) * 0.012; },
  missedFieldGoalSpot: (ytg) => 100 - (ytg + 7),
  punt: (ytg) => (ytg < 30 ? null : 100 - Math.max(12, ytg - 41)),
  kickTry: 0.95, twoPoint: 0.48,
};
const cfg = (over: Partial<AdviserConfig> = {}): AdviserConfig => ({
  side: 0, model: MODEL, math: DMATH, rules: RULES, geometry: GEOMETRY, home: false, truth: () => CHANCES, book: CHANCES, ...over,
});
/** A fourth down at `ytg` yards to the goal with `dist` to go, the offense attacking east. */
const fourth = (ytg: number, dist: number, over: Parameters<typeof view>[0] = {}) =>
  view({ ...over, situation: { down: 4, distanceYd: dist, ballX: GEOMETRY.goalLineEastX - ytg, ...over.situation } });
const best = staffer(ANALYST, 'positionCoach', { seat: 'booth', behavior: { evaluation: 99 } });
const worst = staffer(ANALYST, 'positionCoach', { seat: 'booth', behavior: { evaluation: -99 } });

describe('chart adviser (I5.1.2)', () => {
  it('prices only the last down of its own side', () => {
    const a = chartAdviser(cfg());
    expect(isLastDownFor(fourth(50, 4), 0, 4)).toBe(true);
    expect(a.advise(view({ situation: { down: 3 } }), best, draws(['x']))).toBeNull();
    expect(a.advise(fourth(50, 4, { side: 1 }), best, draws(['x']))).toBeNull();
    expect(a.genericLine(view({ type: 'try_choice', options: ['kick', 'two_point'] }))).toBeNull();
  });

  it('acceptance: a perfect-skill analyst recommends the model\'s best option in every non-close state', () => {
    const a = chartAdviser(cfg());
    let checked = 0;
    const seen = new Set<string>();
    for (let ytg = 2; ytg <= 95; ytg += 3) for (const dist of [1, 2, 4, 7, 11]) for (const score of [[0, 0], [0, 7], [10, 0]] as const) {
      if (dist > ytg) continue;
      const v = fourth(ytg, dist, { requestId: ytg * 100 + dist, situation: { score: [score[0], score[1]], period: 4, clockTenths: 3000 } });
      const truth = priceView(cfg(), v, CHANCES)!;
      const line = a.advise(v, best, draws(['acc', ytg, dist, score[1]]))!;
      seen.add(truth.best);
      if (truth.close) continue;
      expect(line.optionId).toBe(truth.best);
      expect(line.estimates!.length).toBe(truth.options.length);
      checked++;
    }
    expect(checked).toBeGreaterThan(200);
    expect([...seen].sort()).toEqual(['field_goal', 'go', 'punt']);
  });

  it('a weak analyst reads the chances with error; the same draws give the same read', () => {
    expect(analystErrorSd(best)).toEqual({ convert: P('advisor_convert_sd_min'), fieldGoal: P('advisor_fg_sd_min'), puntYd: P('advisor_punt_sd_yd_min') });
    expect(analystErrorSd(worst).convert).toBeCloseTo(P('advisor_convert_sd_max'), 12);
    const r1 = analystChances(CHANCES, worst, draws(['err', 1])), r2 = analystChances(CHANCES, worst, draws(['err', 1]));
    expect(r1.convert(3, 40)).toBe(r2.convert(3, 40));
    const shifts = Array.from({ length: 40 }, (_, i) => analystChances(CHANCES, worst, draws(['err', i])).convert(3, 40) - CHANCES.convert(3, 40));
    expect(shifts.some((x) => Math.abs(x) > 0.02)).toBe(true);
    // Out of range stays out of range; every chance stays off 0 and 1.
    expect(r1.fieldGoal(70)).toBe(0);
    for (const x of shifts) expect(CHANCES.convert(3, 40) + x).toBeGreaterThanOrEqual(P('advisor_chance_floor'));
  });

  it('the generic line is the decision book at the neutral state, not the live score and clock', () => {
    // Fourth and 6 at the opponent's 45, down 10 with five minutes left: the live line goes for it; the book does not.
    const v = fourth(45, 6, { situation: { score: [0, 10], period: 4, clockTenths: 3000 } });
    const live = chartAdviser(cfg()).advise(v, best, draws(['g']))!;
    const book = chartAdviser(cfg()).genericLine(v)!;
    expect(live.optionId).toBe('go');
    expect(book.optionId).toBe('punt');
  });
});
