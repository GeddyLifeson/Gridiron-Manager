// Pass depth probe (margins pass 28): attempt share, completion and yards by air-depth band and pressure, on the
// calibration batch (same games as `cli.ts calibrate`), against nflverse 2022-24 bands (F-measured-rate-0093 and neighbours).
// The QB-estimate and catch-outcome tables print only with a local, uncommitted two-line patch: in qb/stage.ts just before
// `phase = OVER;` at release call `(globalThis as any).__gmThrow?.(relKind, roundYd(landPx), relP, relI, relRead, underPressureNow)`,
// and first thing in catch-point.ts emit() call `(globalThis as any).__gmCatch?.(outcome, contested)`; for the nearest-defender table also call
// `(globalThis as any).__gmNear?.(nearD, defender >= 0)` in tick-resolver/catch-point.ts just before `const placementError`.
// Usage: npx tsx scripts/pass-depth-probe.ts [rules=pro_2026] [games=160] [<module.param>=<n> ...]
import { createRealGame } from '../packages/headless/src/real-game/index.ts';
import { isAttempt, isCompletion } from '../packages/headless/src/calibration/measures.ts';
const opt: Record<string, string> = {};
for (const r of process.argv.slice(2)) { const [k, v] = r.split('='); opt[k!] = v!; }
const ov: Record<string, number> = {};
for (const k of Object.keys(opt)) if (k.includes('.')) ov[k] = Number(opt[k]);
const TQ: [string, number, number, number, number, boolean][] = []; (globalThis as any).__gmThrow = (...a: any[]) => { TQ.push(a as never); EV.push(['T', ...a]); };
const EV: any[] = []; (globalThis as any).__gmNear = (d: number, dd: boolean) => EV.push(['N', d, dd]); (globalThis as any).__gmCatch = (o: string, c: boolean) => EV.push(['C', o, c]);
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

if (TQ.length) {
  console.log(`QB estimate at release (aimed passes ${TQ.filter((x) => x[0] === 'pass').length}): band mean pHat, mean iHat, first-read share, pressured share`);
  for (const [lo, hi] of bands) {
    const s = TQ.filter((x) => x[0] === 'pass' && Math.round(x[1]) >= lo && Math.round(x[1]) <= hi);
    const m = (k: number) => (s.reduce((a, x) => a + (x[k] as number), 0) / s.length).toFixed(3);
    console.log(`${lo}..${hi}: n ${s.length} pHat ${m(2)} iHat ${m(3)} first ${(s.filter((x) => x[4] === 0).length / s.length).toFixed(2)} pressured ${(s.filter((x) => x[5]).length / s.length).toFixed(2)}`);
  }
}

if (EV.length) {
  const out: Record<string, Record<string, number>> = {}; const NEAR: Record<string, number[]> = {};
  for (let i = 0; i < EV.length; i++) {
    const e = EV[i]; if (e[0] !== 'T' || e[1] !== 'pass') continue;
    let j = i + 1; let nd = -1; if (EV[j] && EV[j][0] === 'N') { nd = EV[j][1]; j++; }
    const c = EV[j]; const o = c && c[0] === 'C' ? c[1] + (c[2] ? '*' : '') : 'none';
    const b = bands.find(([lo, hi]) => Math.round(e[2]) >= lo && Math.round(e[2]) <= hi)!; const k = String(b[0]);
    (out[k] ??= {})[o] = (out[k]![o] ?? 0) + 1; if (nd >= 0 && nd < 99 && o.startsWith('catch')) { NEAR[k] ??= []; NEAR[k]!.push(nd); } out[k]!.n = (out[k]!.n ?? 0) + 1;
  }
  console.log('catch outcome by band (share of aimed passes; * contested)');
  for (const [k, r] of Object.entries(out)) console.log(k, Object.entries(r).filter(([o]) => o !== 'n').sort((a, b) => b[1] - a[1]).map(([o, v]) => `${o} ${(v / r.n!).toFixed(3)}`).join(', '));
  console.log('nearest upright defender at catch (yd center to center): band n mean p25 p50 p75, share within 3 yd');
  for (const [k, v] of Object.entries(NEAR)) { v.sort((a, b) => a - b); const q = (p: number) => v[Math.floor(p * (v.length - 1))]!.toFixed(2); console.log(k, v.length, (v.reduce((a, b) => a + b, 0) / v.length).toFixed(2), q(0.25), q(0.5), q(0.75), (v.filter((x) => x < 3).length / v.length).toFixed(2)); }
}
