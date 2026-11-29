// Compares the default area plan with the published staff lists (research/recruiting-area-lists.json).
// Run: npx tsx packages/league/test/recruiting/tools/area-fit.ts [--sweep]
//
// Two checks. `areaStats` compares medians (home cover, states, split states, most coaches on one away
// state, states per coach). `awayMatch` compares, list by list, where the away coaches go: the share of
// the list's away-state assignments (one per coach per state, home and national left out) that the
// default plan for that home state also makes, sum of min(model, list) over sum of list. `--sweep` fits
// area.halfPullKm (F-recruiting-area-0012) on a grid and by leave-one-out.
import { areaSizes, parsePiece, planAreas, type AreaSizes } from '../../../src/recruiting/areas.ts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

interface ListRow { program: string; homeState: string; pooled: boolean; assistants: { areas: { states: string[] }[] }[] }
const LISTS_FILE = join(import.meta.dirname, '../../../../../research/recruiting-area-lists.json');
const LISTS = (JSON.parse(readFileSync(LISTS_FILE, 'utf8')) as { lists: ListRow[] }).lists.filter((l) => l.pooled);
const HOMES = LISTS.map((l) => l.homeState);
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };

function plan(home: string, recruiters: number, sizes: AreaSizes) {
  const prog = { teamId: 1, tier: 'top' as const, prestige: 80, region: home, academics: 50, money: 50, headCoachId: 0, staffIds: Array.from({ length: recruiters + 1 }, (_, i) => i) };
  return planAreas(prog, undefined, undefined, sizes);
}

export function areaStats(recruiters = 10, sizes: AreaSizes = areaSizes()) {
  const homeCover: number[] = [], states: number[] = [], split: number[] = [], max: number[] = [], perCoach: number[] = [];
  for (const home of HOMES) {
    const map = plan(home, recruiters, sizes);
    const count = new Map<string, number>();
    for (const area of Object.values(map)) {
      const regions = new Set(area.map((k) => parsePiece(k).region));
      perCoach.push(regions.size);
      for (const r of regions) count.set(r, (count.get(r) ?? 0) + 1);
    }
    homeCover.push((count.get(home) ?? 0) / recruiters);
    states.push(count.size);
    const away = [...count.entries()].filter(([r]) => r !== home).map(([, c]) => c);
    split.push(away.filter((c) => c >= 2).length);
    max.push(Math.max(...away));
  }
  return { homeCover: median(homeCover), states: median(states), split: median(split), maxAway: median(max), perCoach: median(perCoach) };
}

function listAway(l: ListRow): Map<string, number> {
  const c = new Map<string, number>();
  for (const a of l.assistants) for (const r of new Set(a.areas.flatMap((x) => x.states))) if (r !== l.homeState && r !== 'NATL') c.set(r, (c.get(r) ?? 0) + 1);
  return c;
}
function modelAway(home: string, sizes: AreaSizes): Map<string, number> {
  const c = new Map<string, number>();
  for (const area of Object.values(plan(home, 10, sizes))) for (const r of new Set(area.map((k) => parsePiece(k).region))) if (r !== home) c.set(r, (c.get(r) ?? 0) + 1);
  return c;
}
const topStates = (m: Map<string, number>, k: number): string[] => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, k).map(([s]) => s);

/** Share of the lists' away-state assignments the default plan also makes, and the per-list detail. */
export function awayMatch(sizes: AreaSizes = areaSizes(), lists: readonly ListRow[] = LISTS) {
  let hit = 0, total = 0;
  const rows = lists.map((l) => {
    const a = listAway(l), m = modelAway(l.homeState, sizes);
    let h = 0, t = 0;
    for (const [s, n] of a) { h += Math.min(n, m.get(s) ?? 0); t += n; }
    hit += h; total += t;
    return { program: l.program, list: topStates(a, 4), model: topStates(m, 4), match: t > 0 ? h / t : 1 };
  });
  return { match: total > 0 ? hit / total : 1, rows };
}

const GRID = Array.from({ length: 35 }, (_, i) => 300 + 50 * i);
function bestKm(lists: readonly ListRow[]): number {
  let best = GRID[0]!, bestMatch = -1;
  for (const km of GRID) { const m = awayMatch({ ...areaSizes(), halfPullKm: km }, lists).match; if (m > bestMatch + 1e-12) { best = km; bestMatch = m; } }
  return best;
}

if (process.argv[1]?.endsWith('area-fit.ts')) {
  console.log('model', areaStats());
  console.log('lists', { homeCover: 0.77, states: 12, split: 4.5, maxAway: 5, perCoach: 3 });
  const now = awayMatch();
  console.log(`away match ${now.match.toFixed(3)} (talent only ${awayMatch({ ...areaSizes(), halfPullKm: 0 }).match.toFixed(3)})`);
  for (const r of now.rows) console.log(`  ${r.program}: list ${r.list.join(',')} | model ${r.model.join(',')} | ${r.match.toFixed(2)}`);
  if (process.argv.includes('--sweep')) {
    for (const km of GRID) console.log(`  halfPullKm ${km}: ${awayMatch({ ...areaSizes(), halfPullKm: km }).match.toFixed(3)}`);
    const picks = LISTS.map((_, i) => bestKm(LISTS.filter((__, j) => j !== i)));
    let hit = 0, total = 0;
    LISTS.forEach((l, i) => { const r = awayMatch({ ...areaSizes(), halfPullKm: picks[i]! }, [l]); const t = [...listAway(l).values()].reduce((x, y) => x + y, 0); hit += r.match * t; total += t; });
    console.log(`best ${bestKm(LISTS)} km; leave-one-out picks ${picks.join(' ')}; held-out match ${(hit / total).toFixed(3)}`);
  }
}
