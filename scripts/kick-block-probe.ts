// Kick block probe: replays captured field goal, try and punt snaps many times on the tick engine and counts blocks.
// Usage: npx tsx scripts/kick-block-probe.ts <ruleSetId> <repsPerSpot> <processes> [name=value ...]
// Much faster than st-probe for block rates: only the kick plays are simulated. Each child plays real games until it
// has captured one field goal, one try and one punt (with the callers' own units and players), then replays each at
// set distances with fresh play numbers, so every replay draws its own streams (J13.2.1). Tuning aid only.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { PlayInput, Resolver, TruthEvent } from '@gm/schema';
import { Contract, field } from '@gm/engine-core';
import { flow } from '@gm/engine-game';
import { season } from '@gm/world';

const [rulesId = 'pro_2026', repsArg = '200', procsArg = '4', ...rest] = process.argv.slice(2);
const reps = Number(repsArg), procs = Number(procsArg);
const overrides: Record<string, number> = {};
for (const a of rest) { const [k, v] = a.split('='); overrides[k!] = Number(v); }

/** FG distances probed (kick distance = yards to goal + 17 at the pro hash spot). */
const FG_DIST = [20, 25, 30, 35, 40, 45, 50, 55];
const PUNT_FROM = [35, 45, 55, 65];

interface Tally { n: number; blocked: number; good: number }

if (process.env.KB_CHILD) {
  const seed = process.env.KB_CHILD;
  const core = season.createRealGameCore(rulesId, { paramOverrides: overrides });
  const geometry = field.fieldGeometry(core.rules);
  const caught: Partial<Record<'fg' | 'try' | 'punt', PlayInput>> = {};
  const all: Record<'fg' | 'try' | 'punt', PlayInput[]> = { fg: [], try: [], punt: [] };
  const GAMES = Number(process.env.KB_GAMES ?? 3);
  let resolver: Resolver | null = null;
  for (let g = 0; g < GAMES || !(caught.fg && caught.try && caught.punt); g++) {
    const input = core.input(g, (BigInt('0x' + seed) + BigInt(g) * 0x9e3779b97f4a7c15n & 0xffffffffffffffffn).toString(16).padStart(16, '0'));
    const deps = core.deps(input);
    const inner = deps.resolver;
    resolver = inner;
    const spy: Resolver = {
      id: inner.id, version: inner.version, mayProduceSavedResults: inner.mayProduceSavedResults,
      simulatePlay(pi: PlayInput) {
        const s = pi.calls.snapping;
        if (s.unit === 'kick') {
          if (s.kickKind === 'field_goal') { caught.fg ??= pi; all.fg.push(pi); }
          if (s.kickKind === 'try_kick') { caught.try ??= pi; all.try.push(pi); }
          if (s.kickKind === 'punt' && pi.calls.opposing.unit === 'return') { caught.punt ??= pi; all.punt.push(pi); }
        }
        return inner.simulatePlay(pi);
      },
    };
    flow.simulateGame(input, { ...deps, resolver: spy });
  }
  const out: Record<string, Tally> = {};
  const tally = (key: string, ev: readonly TruthEvent[]): void => {
    const t = out[key] ?? (out[key] = { n: 0, blocked: 0, good: 0 });
    t.n++;
    const b = ev.find((e) => e.type === 'contest' && e.contest === 'kickBlock');
    if (b && b.type === 'contest') {
      t.blocked++;
      if (process.env.KB_SPOTS && b.spot && cur) process.stderr.write(`${key}: blocker at depth ${((b.spot.x - cur.ballX) * cur.attackDir).toFixed(1)} lat ${(b.spot.y - cur.ballY).toFixed(1)} slot ${curOpp.findIndex((x) => x.playerId === b.winnerId)}\n`);
    }
  };
  let play = 10000;
  let cur: { ballX: number; ballY: number; attackDir: number } | null = null;
  let curOpp: readonly { playerId: string | number }[] = [];
  const replay = (base0: PlayInput | PlayInput[], toGoal: number | null, key: string, rushK: number | null = null): void => {
   const bases = Array.isArray(base0) ? base0 : [base0];
   for (let r0 = 0; r0 < reps; r0++) {
    const base = bases[r0 % bases.length]!;
    const dir = base.situation.attackDir;
    // Move the spot so the ball is `toGoal` yards short of the goal line the kicking team attacks.
    const baseToGoal = Contract.yardsToGoal(geometry, base.situation.ballX, dir);
    {
      const situation = { ...base.situation, playNumber: ++play, ballX: base.situation.ballX + dir * (baseToGoal - (toGoal ?? baseToGoal)) };
      cur = situation; curOpp = base.calls.opposing.players;
      // A forced punt rush count: every share but the one for `rushK` reads 0 (6 = all of r0..r5 at 0).
      const params = rushK === null ? base.params : { version: base.params.version, has: (n: string) => base.params.has(n), num: (n: string) => (n.startsWith('stlook.puntRush.r') ? (n === `stlook.puntRush.r${rushK}` ? 1 : 0) : base.params.num(n)) };
      const res = resolver!.simulatePlay({ ...base, params, situation, options: { detail: 'summary' } });
      tally(key, res.truth.events);
    }
   }
  };
  const puntOnly = !!process.env.KB_PUNT_ONLY;
  if (caught.fg && !puntOnly) for (const d of FG_DIST) replay(all.fg, d - 17, `fg ${d}`);
  if (caught.try && !puntOnly) replay(all.try, null, 'try');
  if (caught.punt) {
    for (const f of PUNT_FROM) replay(all.punt, f, `punt own ${100 - f}`);
    // By rush count at midfield, for the fit to blocks by rusher count (PFF puntRushers).
    for (let k = 0; k <= 6; k++) replay(all.punt, 55, `punt rush ${k}`, k);
    const o = caught.punt.calls.opposing;
    if (o.unit === 'return') replay({ ...caught.punt, calls: { ...caught.punt.calls, opposing: { ...o, returnKind: 'punt_block' } } }, 55, 'punt block call');
  }
  process.stdout.write(JSON.stringify(out));
} else {
  const self = fileURLToPath(import.meta.url);
  const runs = await Promise.all(Array.from({ length: procs }, (_, i) => new Promise<Record<string, Tally>>((res, rej) => {
    const child = spawn(process.execPath, ['--import', 'tsx', self, rulesId, String(reps), '1', ...rest], { env: { ...process.env, KB_CHILD: (0x51ab0000 + i * 7919).toString(16).padStart(16, '0') }, stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    child.stdout.on('data', (d) => { buf += d; });
    child.on('close', (code) => (code === 0 ? res(JSON.parse(buf)) : rej(new Error(`child ${i} exit ${code}`))));
  })));
  const all: Record<string, Tally> = {};
  for (const r of runs) for (const [k, t] of Object.entries(r)) { const a = all[k] ?? (all[k] = { n: 0, blocked: 0, good: 0 }); a.n += t.n; a.blocked += t.blocked; }
  console.log(`${rulesId} kick block probe, ${reps} reps x ${procs} processes ${Object.keys(overrides).length ? JSON.stringify(overrides) : ''}`);
  for (const [k, t] of Object.entries(all)) console.log(`  ${k.padEnd(14)} blocked ${(100 * t.blocked / t.n).toFixed(2)}%  (${t.blocked} of ${t.n})`);
}
