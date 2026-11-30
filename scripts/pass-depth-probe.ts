// Pass depth probe (margins pass 28): attempt share, completion and yards by air-depth band and pressure, on the
// calibration batch (same games as `cli.ts calibrate`), against nflverse 2022-24 bands (F-measured-rate-0093 and neighbours).
// Usage: npx tsx scripts/pass-depth-probe.ts [rules=pro_2026] [games=160] [<module.param>=<n> ...]
import { createRealGame } from '../packages/headless/src/real-game/index.ts';
import { isAttempt, isCompletion } from '../packages/headless/src/calibration/measures.ts';
const opt: Record<string, string> = {};
for (const r of process.argv.slice(2)) { const [k, v] = r.split('='); opt[k!] = v!; }
const ov: Record<string, number> = {};
for (const k of Object.keys(opt)) if (k.includes('.')) ov[k] = Number(opt[k]);
const games = Number(opt.games ?? '160');
const batch = createRealGame(opt.rules ?? 'pro_2026', { resolver: 'tick', book: true, paramOverrides: ov }).batch(games, 10, '0000000000000001', () => {});
const plays = batch.groups.flatMap((g) => g.plays);
const att = plays.filter((r) => isAttempt(r) && r.airYd !== null);
const bands: [number, number][] = [[-99, -1], [0, 0], [1, 5], [6, 10], [11, 15], [16, 20], [21, 30], [31, 99]];
const real: Record<string, [number, number]> = { '-99': [0.180, 0.787], '0': [0.042, 0.699], '1': [0.300, 0.743], '6': [0.183, 0.628], '11': [0.116, 0.566], '16': [0.078, 0.520], '21': [0.062, 0.372], '31': [0.040, 0.291] };
console.log(`attempts ${att.length}; band: share (real) cmp (real) yac/cmp y/a | clean cmp, pressured cmp`);
for (const [lo, hi] of bands) {
  const s = att.filter((r) => Math.round(r.airYd!) >= lo && Math.round(r.airYd!) <= hi);
  const c = s.filter(isCompletion);
  const cl = s.filter((r) => !r.pressure), pr = s.filter((r) => r.pressure);
  const f = (n: number) => n.toFixed(3);
  const rr = real[String(lo)]!;
  console.log(`${lo}..${hi}: ${f(s.length / att.length)} (${rr[0]}) ${f(c.length / s.length)} (${rr[1]}) ${(c.reduce((a, r) => a + (r.yardsAfterCatch ?? 0), 0) / c.length).toFixed(2)} ${(s.reduce((a, r) => a + r.yardsGained, 0) / s.length).toFixed(2)} | ${f(cl.filter(isCompletion).length / cl.length)} ${f(pr.filter(isCompletion).length / pr.length)}`);
}
