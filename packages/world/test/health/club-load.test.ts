import { describe, expect, it } from 'vitest';
import { seedFromHex } from '@gm/engine-core';
import { clubLoad } from '../../src/health/club-load.ts';

const seed = seedFromHex('00000000c0ffee01');

describe('club injury load (health/club-load.ts)', () => {
  it('is deterministic and neutral where the level draws none', () => {
    expect(clubLoad(seed, 7, 2030, 'pro')).toBe(clubLoad(seed, 7, 2030, 'pro'));
    expect(clubLoad(seed, 7, 2030, 'college')).toBe(1);
    expect(clubLoad(seed, 7, 2030, 'unknown')).toBe(1);
  });

  it('has mean about 1, log-SD about 0.21 and year-to-year autocorrelation about 0.79', () => {
    const xs: number[] = [], ys: number[] = [];
    let sum = 0, n = 0;
    for (let team = 1; team <= 400; team++) {
      const a = clubLoad(seed, team, 2030, 'pro'), b = clubLoad(seed, team, 2031, 'pro');
      xs.push(Math.log(a)); ys.push(Math.log(b)); sum += a; n++;
    }
    const mean = (v: number[]): number => v.reduce((s, x) => s + x, 0) / v.length;
    const mx = mean(xs), my = mean(ys);
    const sd = Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0) / (xs.length - 1));
    const r = xs.reduce((s, x, i) => s + (x - mx) * (ys[i]! - my), 0) / Math.sqrt(xs.reduce((s, x) => s + (x - mx) ** 2, 0) * ys.reduce((s, y) => s + (y - my) ** 2, 0));
    expect(sum / n).toBeGreaterThan(0.96); expect(sum / n).toBeLessThan(1.04);
    expect(sd).toBeGreaterThan(0.18); expect(sd).toBeLessThan(0.24);
    expect(r).toBeGreaterThan(0.72); expect(r).toBeLessThan(0.86);
  });
});
