// Pace gap probe (margins pass 23; scripts/pace-probe.ts is the older one on the phase-0 game): plays per team and snap-to-snap game clock, measured the way research/pace/pace_nfl2.py
// measures the real league (nflverse 2022-24), so the two sit side by side.
// Usage: npx tsx scripts/pace-gap-probe.ts <ruleSetId> <iss> <games> [procs=4] [<param>=<n> ...]
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { season } from '@gm/world';
import { field } from '@gm/engine-core';
import { stats } from '@gm/engine-game';

const [rulesId = 'pro_2026', issS = '50', n = '32', ...rest] = process.argv.slice(2);
const opt: Record<string, string> = {};
for (const r of rest) { const [k, v] = r.split('='); opt[k!] = v!; }
const ov: Record<string, number> = {};
for (const k of Object.keys(opt)) if (k.includes('.')) ov[k] = Number(opt[k]);
const core = season.createRealGameCore(rulesId, { paramOverrides: ov } as any);
const sm = stats.createStatsModule({ geometry: field.fieldGeometry(core.rules), params: core.params });
const S: Record<string, number[]> = {};
const push = (k: string, v: number) => { (S[k] ??= []).push(v); };
const N = Number(n), procs = Math.max(1, Number(opt.procs ?? '1'));
const child = process.env.PACE_CHILD;
const [i0, i1] = child ? child.split(',').map(Number) as [number, number] : [0, procs > 1 ? 0 : N];
if (!child && procs > 1) {
  const per = Math.ceil(N / procs);
  const parts = await Promise.all(Array.from({ length: procs }, (_, k) => new Promise<any>((res, rej) => {
    const c = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), ...process.argv.slice(2)],
      { env: { ...process.env, PACE_CHILD: `${k * per},${Math.min(N, (k + 1) * per)}` }, stdio: ['ignore', 'pipe', 'inherit'] });
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.on('close', (code) => code === 0 ? res(JSON.parse(out)) : rej(new Error('child ' + code)));
  })));
  for (const p of parts) for (const k of Object.keys(p)) for (const v of p[k]) push(k, v);
}
for (let i = i0; i < i1; i++) {
  const seed = (0x3000 + i * 7919).toString(16).padStart(16, '0');
  const iss = Number(issS);
  const inp = { ...core.input(i, seed), teams: [season.placeholderTeam(0, iss, season.UNIT_JERSEYS), season.placeholderTeam(1, iss, season.UNIT_JERSEYS)] } as any;
  const res: any = core.simulate(inp);
  const rows = res.records.map((rec: any, k: number) => sm.playByPlay(rec, res.records[k + 1] ?? null));
  let plays = 0, kneelSpike = 0, noHuddle = 0, drives = new Set<string>(), timeouts = 0;
  rows.forEach((r: any, k: number) => {
    if (r.playKind !== 'scrimmage' || r.kickKind) return;
    if (r.offenseKind === 'kneel' || r.offenseKind === 'spike') { kneelSpike++; return; }
    if (r.noPlay) return;
    plays++; drives.add(r.driveNumber); if (r.noHuddle) noHuddle++;
    const nx = rows[k + 1];
    const q13 = r.period <= 3 && r.clockTenths > 1200; // outside 2:00 crude (period clock)
    if (!nx || r.snapToSnapTenths === null || nx.playKind !== 'scrimmage' || nx.kickKind || nx.noPlay || r.penalties.length) return;
    if (!q13 || r.touchdown || r.firstDown && false) return;
    const s = r.snapToSnapTenths / 10;
    const inc = r.resultType === 'incomplete' || r.resultType === 'pass_incomplete';
    if (inc) push('gap:incomplete', s);
    else if (!r.dropback || r.sack || r.scramble || r.resultType === 'complete' || r.yardsAfterCatch !== null) {
      push('gap:inplay', s); push(nx.noHuddle ? 'gap:inplay:nextNoHuddle' : 'gap:inplay:nextHuddle', s);
      push(r.dropback ? 'gap:inplay:afterPass' : 'gap:inplay:afterRun', s);
    }
  });
  push('plays', plays / 2); push('kneelSpike', kneelSpike); push('noHuddleShare', noHuddle / Math.max(1, plays)); push('drivesPerTeam', drives.size / 2);
  push('playsPerDrive', plays / Math.max(1, drives.size));
}
if (child) { process.stdout.write(JSON.stringify(S)); process.exit(0); }
const q = (a: number[], p: number) => { const b = [...a].sort((x, y) => x - y); return b[Math.min(b.length - 1, Math.floor(p * b.length))]!; };
for (const k of Object.keys(S).sort()) { const a = S[k]!; const m = a.reduce((x, y) => x + y, 0) / a.length;
  console.log(`${k.padEnd(28)} n=${String(a.length).padStart(6)} mean=${m.toFixed(2)} p10=${q(a, 0.1).toFixed(1)} p25=${q(a, 0.25).toFixed(1)} p50=${q(a, 0.5).toFixed(1)} p75=${q(a, 0.75).toFixed(1)} p90=${q(a, 0.9).toFixed(1)}`); }
