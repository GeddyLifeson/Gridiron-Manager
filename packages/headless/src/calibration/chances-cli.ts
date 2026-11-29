// Measures the engine's last-down chances (chances.ts) over a batch of real games and prints the table as JSON.
// Usage: tsx packages/headless/src/calibration/chances-cli.ts --rules pro_2026 --games 400 --resolver tick|reference
//   --seed 16hex [--from i] [--out file]. Game seeds come from the master seed and index (batch.ts), so ranges can be
//   run in parallel processes and their counts added (`--counts` prints raw counts for that).
// Merge: --merge a.json,b.json (raw counts files) prints the summed table; with --ts the table as the JSON body of an
// app-services engine-chances-table.ts entry.
import { readFileSync, writeFileSync } from 'node:fs';
import { field } from '@gm/engine-core';
import { flow, stats } from '@gm/engine-game';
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
const counts = emptyCounts();
const t0 = Date.now();
for (let i = from; i < from + games; i++) {
  const input = core.input(i, gameSeedHex(seed, i));
  const res = flow.simulateGame(input, core.deps(input));
  countGame(counts, res.records.map((rec, k) => st.playByPlay(rec, res.records[k + 1] ?? null)));
  if ((i - from + 1) % 50 === 0) console.error(`  ${i - from + 1} of ${games} games, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const text = JSON.stringify(argv.includes('--counts') ? counts : { rules: rulesId, resolver: which, seed, from, ...tableOf(counts) }, null, 1);
const out = arg('out');
if (out) writeFileSync(out, text); else console.log(text);
