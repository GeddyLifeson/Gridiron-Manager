// Punt shield diagnostic: replays captured punts with full trajectories and reports, at the kick, how close each
// rusher got to the punter and whether he was still engaged; plus how often rushers shed a protector before the kick.
// Usage: npx tsx scripts/punt-shield-diag.ts <reps> [name=value ...]. Tuning aid only.
import type { PlayInput, Resolver, TruthEvent } from '@gm/schema';
import { tick } from '@gm/engine-core';
import { flow } from '@gm/engine-game';
import { season } from '@gm/world';

const [repsArg = '100', ...rest] = process.argv.slice(2);
const reps = Number(repsArg);
const overrides: Record<string, number> = {};
for (const a of rest) { const [k, v] = a.split('='); overrides[k!] = Number(v); }
const core = season.createRealGameCore('pro_2026', { paramOverrides: overrides });
const punts: PlayInput[] = [];
let resolver: Resolver | null = null;
for (let g = 0; punts.length < 3 && g < 10; g++) {
  const input = core.input(g, (0x77aa0000n + BigInt(g) * 7919n).toString(16).padStart(16, '0'));
  const deps = core.deps(input);
  const inner = deps.resolver; resolver = inner;
  const spy: Resolver = { id: inner.id, version: inner.version, mayProduceSavedResults: inner.mayProduceSavedResults,
    simulatePlay(pi: PlayInput) { const s = pi.calls.snapping; if (s.unit === 'kick' && s.kickKind === 'punt' && pi.calls.opposing.unit === 'return') punts.push(pi); return inner.simulatePlay(pi); } };
  flow.simulateGame(input, { ...deps, resolver: spy });
}
let play = 20000;
const minD: number[] = [];
let n = 0, blocked = 0, sheds = 0, kicks = 0;
const getOff: number[] = [];
const hist = new Map<string, number>();
for (let r = 0; r < reps; r++) {
  const base = punts[r % punts.length]!;
  const res = resolver!.simulatePlay({ ...base, situation: { ...base.situation, playNumber: ++play }, options: { detail: 'full' } });
  n++;
  const ev = res.truth.events as readonly TruthEvent[];
  if (ev.some((e) => e.type === 'contest' && e.contest === 'kickBlock')) blocked++;
  const frames = tick.decodeTrajectory(res.trajectory as never);
  let kickT = -1, punter = -1;
  for (let i = 1; i < frames.length; i++) { if (frames[i - 1]!.ball.kind === 'held' && frames[i]!.ball.kind !== 'held') { kickT = i; punter = frames[i - 1]!.ball.carrierSlot; break; } }
  if (kickT < 0 || punter < 0) continue;
  kicks++;
  getOff.push((frames[kickT]!.tick - frames[0]!.tick) * 0.05);
  const f = frames[kickT]!, from = punter < 11 ? 11 : 0;
  const kickTime = f.tick;
  for (const e of ev) if (e.type === 'contest' && e.contest === 'passBlock' && e.t <= kickTime * 0.05 + 0.01) {
    const winSide = base.calls.opposing.players.some((p) => p.playerId === e.winnerId); if (winSide) sheds++;
  }
  let best = Infinity, bestEng = false;
  for (let s = from; s < from + 11; s++) {
    const d = Math.hypot(f.x[s]! - f.x[punter]!, f.y[s]! - f.y[punter]!);
    if (d < best) { best = d; bestEng = f.advantage[s] !== null; }
  }
  minD.push(best);
  const bucket = `${Math.min(8, Math.floor(best))}${bestEng ? ' engaged' : ' free'}`;
  hist.set(bucket, (hist.get(bucket) ?? 0) + 1);
}
minD.sort((a, b) => a - b);
console.log(`punts ${n} kicked ${kicks} blocked ${blocked} sheds-before-kick ${sheds} getOff mean ${(getOff.reduce((a, b) => a + b, 0) / getOff.length).toFixed(2)}s`);
console.log(`nearest rusher to punter at kick: p10 ${minD[Math.floor(minD.length * 0.1)]?.toFixed(1)} p50 ${minD[Math.floor(minD.length * 0.5)]?.toFixed(1)} min ${minD[0]?.toFixed(1)}`);
console.log([...hist.entries()].sort().map(([k, v]) => `${k}: ${v}`).join(' | '));
if (process.env.TRACE) {
  const base = punts[0]!;
  const res = resolver!.simulatePlay({ ...base, situation: { ...base.situation, playNumber: 99999 }, options: { detail: 'full' } });
  const frames = tick.decodeTrajectory(res.trajectory as never);
  const opp = base.calls.opposing.players.map((p) => p.playerId);
  for (const e of res.truth.events) if (e.type === 'contest' || e.type === 'snap' || e.type === 'kick' || e.type === 'detail') console.log(JSON.stringify(e).slice(0, 200));
  for (const f of frames) {
    if (f.tick < 0 || f.tick > 24) continue;
    console.log(f.tick, f.ball.kind, f.ball.carrierSlot, Array.from({ length: 22 }, (_, s) => `${s}:${f.x[s]!.toFixed(1)},${f.y[s]!.toFixed(1)}${f.advantage[s] !== null ? '*' + f.advantage[s]!.toFixed(2) : ''}`).join(' '));
  }
  void opp;
}
