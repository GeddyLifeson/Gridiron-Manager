// Measures the engine's last-down chances (chances.ts) over a batch of real games and prints the table as JSON.
// Usage: tsx packages/headless/src/calibration/chances-cli.ts --rules pro_2026 --games 400 --resolver tick|reference
//   --seed 16hex [--from i] [--out file]. Game seeds come from the master seed and index (batch.ts), so ranges can be
//   run in parallel processes and their counts added (`--counts` prints raw counts for that).
// Merge: --merge a.json,b.json (raw counts files) prints the summed table; with --ts the table as the JSON body of an
// app-services engine-chances-table.ts entry.
// Matchup (thread "Add matchup effects to conversions and punts"): --gap d [--gap-side s] [--off-gap o] [--punt-gap p] raises side s's offense unit
// (every grade but decision_risk) and its punter's punting grades by d ISS and lowers the other side's by d; the
// defense, kick and return units stay at the level. Counts come back per side ({ plus, minus }, --counts only), so
// one batch gives the engine's conversion and punt response at +d and -d; run --gap-side 0 and 1 to cancel the home edge.
// --off-gap and --punt-gap set the offense and punter gaps apart (default d each; --gap must still be non-zero).
import { readFileSync, writeFileSync } from 'node:fs';
import { field } from '@gm/engine-core';
import { flow, stats } from '@gm/engine-game';
import type { GameInput, SimPlayer, SimTeam } from '@gm/schema';
import { season } from '@gm/world';
import { gameSeedHex } from './batch.ts';
import { countGame, emptyCounts, mergeCounts, tableOf, type ChanceCounts } from './chances.ts';

const argv = process.argv.slice(2);
const arg = (k: string, d?: string): string | undefined => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const merge = arg('merge');
if (merge) {
  const all = merge.split(',').map((f) => JSON.parse(readFileSync(f, 'utf8')) as ChanceCounts);
  const t = tableOf(all.reduce((a, b) => mergeCounts(a, b), emptyCounts()));
  console.log(JSON.stringify(t, (_k, v) => (v === Infinity ? null : v)));
  process.exit(0);
}
const rulesId = arg('rules', 'pro_2026')!;
const games = Number(arg('games', '200')), from = Number(arg('from', '0'));
const seed = arg('seed', '00000000c4a2ce01')!;
const which = arg('resolver', season.DEFAULT_REAL_RESOLVER) as 'tick' | 'reference';
const core = season.createRealGameCore(rulesId, { resolver: which });
const st = stats.createStatsModule({ geometry: field.fieldGeometry(core.rules), params: core.params });
const gap = Number(arg('gap', '0')), puntGap = Number(arg('punt-gap', String(gap))), offGap = Number(arg('off-gap', String(gap))), gapSide = Number(arg('gap-side', '0')) as 0 | 1;
/** Punting grades the tick kick operation reads (kick-op.ts). */
const PUNT_GRADES = ['leg_strength_punt', 'hang_time', 'directional_punting', 'punt_get_off_time'];
const shift = (p: SimPlayer, d: number, only?: readonly string[]): SimPlayer => ({
  ...p, attributes: Object.fromEntries(Object.entries(p.attributes).map(([k, v]) => [k, (only ? only.includes(k) : k !== 'decision_risk') ? Math.min(100, Math.max(0, v + d)) : v])),
});
const gapTeam = (t: SimTeam, sign: number): SimTeam => {
  const off = new Set(t.depth['offense'] ?? []), punter = (t.depth['kick:punt'] ?? t.depth['kick'])?.[10];
  return { ...t, players: t.players.map((p) => (off.has(p.playerId) ? shift(p, sign * offGap) : p.playerId === punter ? shift(p, sign * puntGap, PUNT_GRADES) : p)) };
};
const withGap = (input: GameInput): GameInput => (gap === 0 ? input : {
  ...input, teams: input.teams.map((t, s) => gapTeam(t, s === gapSide ? 1 : -1)) as unknown as GameInput['teams'],
});
const counts = emptyCounts(), plus = emptyCounts(), minus = emptyCounts();
const t0 = Date.now();
for (let i = from; i < from + games; i++) {
  const input = withGap(core.input(i, gameSeedHex(seed, i)));
  const res = flow.simulateGame(input, core.deps(input));
  const rows = res.records.map((rec, k) => st.playByPlay(rec, res.records[k + 1] ?? null));
  countGame(counts, rows);
  if (gap !== 0) { countGame(plus, rows, gapSide); countGame(minus, rows, (1 - gapSide) as 0 | 1); }
  if ((i - from + 1) % 50 === 0) console.error(`  ${i - from + 1} of ${games} games, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const raw = gap !== 0 ? { gap, offGap, puntGap, gapSide, plus, minus } : counts;
const text = JSON.stringify(argv.includes('--counts') ? raw : { rules: rulesId, resolver: which, seed, from, ...tableOf(counts) }, null, 1);
const out = arg('out');
if (out) writeFileSync(out, text); else console.log(text);
