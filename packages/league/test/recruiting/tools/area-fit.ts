// Compares the default area plan with the published staff lists (research/recruiting-area-lists.json).
// Run: npx tsx packages/league/test/recruiting/tools/area-fit.ts
import { parsePiece, planAreas } from '../../../src/recruiting/areas.ts';

const HOMES = ['NC', 'WV', 'AL', 'AR', 'AL', 'PA', 'FL', 'MI', 'FL', 'FL'];
const median = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2; };
export function areaStats(recruiters = 10) {
  const homeCover: number[] = [], states: number[] = [], split: number[] = [], max: number[] = [], perCoach: number[] = [];
  for (const home of HOMES) {
    const prog = { teamId: 1, tier: 'top' as const, prestige: 80, region: home, academics: 50, money: 50, headCoachId: 0, staffIds: Array.from({ length: recruiters + 1 }, (_, i) => i) };
    const map = planAreas(prog, undefined);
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
if (process.argv[1]?.endsWith('area-fit.ts')) {
  console.log('model', areaStats());
  console.log('lists', { homeCover: 0.77, states: 12, split: 4.5, maxAway: 5, perCoach: 3 });
}
