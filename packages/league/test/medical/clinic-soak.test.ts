// Clinic soak (485 handoff item 1): do the spreads of clinician skill and caution (clinic.accuracySd,
// clinic.cautionSd) give club injury burden more year-to-year persistence than the real AGL r of 0.29
// (F-medcal-0002, Verified)? Clubs draw a trainer and a physician, play two seasons of injuries through the
// real case machinery (openCase, caseDay) with the same staff, and the days out are correlated across clubs.
// The injury count and mechanism mix are soak fixtures (luck only); the staff are the only persistent thing.
import { expect, it } from 'vitest';
import { P } from '../../src/medical/index.ts';
import { stream, seedFromNumber } from '@gm/engine-core';
import { foulsInjuries } from '@gm/engine-core';
const { REGION_TABLE, pickRegion } = foulsInjuries;
import { caseDay, openCase, numericGrades, row, type MedicalStaff, type MedicalCase } from '../../src/medical/index.ts';
import { CATALOGUE, PRO, injury, streams } from './helpers.ts';

const MECH = Object.keys(REGION_TABLE) as (keyof typeof REGION_TABLE)[];
function daysOut(c0: MedicalCase, st: MedicalStaff, sf: ReturnType<typeof streams>): number {
  let c = c0, out = 0;
  for (let d = c0.occurredDay + 1; d < c0.occurredDay + 500 && c.status === 'active'; d++) {
    if (c.shown.known && c.shown.state === 'not_cleared') out++;
    c = caseDay(c, d, { staff: st, rules: PRO, namedInReport: new Set(), consultantAvailable: true }, sf).case;
  }
  return out;
}
function season(seed: number, club: number, yr: number, st: MedicalStaff, lambda: number): number {
  const s = stream(seedFromNumber(seed), 'soak', [club, yr]);
  // Poisson count (soak fixture)
  let k = 0, L = Math.exp(-lambda), p = 1; do { k++; p *= s.uniform(); } while (p > L); k--;
  let tot = 0;
  for (let i = 0; i < k; i++) {
    const m = MECH[Math.floor(s.uniform() * MECH.length)]!;
    const region = pickRegion(REGION_TABLE[m], s.uniform());
    const grades = numericGrades(row(CATALOGUE, region));
    const grade = grades.length ? grades[Math.min(grades.length - 1, Math.floor(s.uniform() * grades.length))]! : null;
    const ev = injury(region, { grade, day: 1000, teamId: club, injuryId: seed * 1e7 + club * 1e5 + yr * 1e3 + i, hideable: region !== 'concussion' });
    const c = openCase(ev, { catalogue: CATALOGUE, staff: st, rules: PRO, toughness: 0.5, priorConcussionDays: [], evaluationMissed: false }, streams(seed * 7 + yr));
    if (c) tot += Math.min(daysOut(c, st, streams(seed * 7 + yr)), 140);
  }
  return tot;
}
const clamp = (x: number) => Math.min(1, Math.max(0, x));
function corr(a: number[], b: number[]) { const n = a.length, ma = a.reduce((x, y) => x + y) / n, mb = b.reduce((x, y) => x + y) / n; let sab = 0, saa = 0, sbb = 0; for (let i = 0; i < n; i++) { sab += (a[i]! - ma) * (b[i]! - mb); saa += (a[i]! - ma) ** 2; sbb += (b[i]! - mb) ** 2; } return sab / Math.sqrt(saa * sbb); }
it('clinic soak: staff spread stays under the real year-to-year persistence', () => {
  const lambda = Number(process.env.SOAK_LAMBDA ?? 40);
  for (const [aSd, cSd] of (process.env.SOAK_SDS ?? `${P('clinic.accuracySd')},${P('clinic.cautionSd')};0.5,0.5`).split(';').map((x) => x.split(',').map(Number))) {
    const y1: number[] = [], y2: number[] = [];
    for (let rep = 0; rep < Number(process.env.SOAK_REPS ?? 2); rep++) for (let club = 0; club < 32; club++) {
      const z = stream(seedFromNumber(99 + rep), 'staff', [club]);
      const acc = 0.6 * clamp(0.5 + aSd! * z.normal()) + 0.4 * clamp(0.5 + aSd! * z.normal());
      const st: MedicalStaff = { physicianId: 1, trainerId: 2, consultantIds: [], diagnosticAccuracy: acc, caution: clamp(0.5 + cSd! * z.normal()) };
      y1.push(season(rep + 1, club, 1, st, lambda)); y2.push(season(rep + 1, club, 2, st, lambda));
    }
    const all = [...y1, ...y2], m = all.reduce((x, y) => x + y) / all.length, sd = Math.sqrt(all.reduce((x, y) => x + (y - m) ** 2, 0) / all.length);
    expect(corr(y1, y2)).toBeLessThan(0.29);
    console.log(`accSd ${aSd} cauSd ${cSd}: mean days ${m.toFixed(0)} (games ${(m / 7).toFixed(1)}) CV ${(sd / m).toFixed(3)} yty r ${corr(y1, y2).toFixed(3)}`);
  }
}, 600000);
