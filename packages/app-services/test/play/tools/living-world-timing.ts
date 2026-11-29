// Times each world step over seasons of a career-bound world (livingWorld on), with the TEST DOUBLE game
// port, so the cost of each step shows apart from the games. Run: npx tsx packages/app-services/test/play/tools/living-world-timing.ts [seasons] [off]
import { generation, loop } from '@gm/world';
import { appWorldContent } from '../../../src/newgame/content.ts';
import { worldLogInput } from '../../../src/newgame/event-types.ts';
import { bindSystems } from '../../../src/newgame/binding.ts';

const SEASONS = Number(process.argv[2] ?? 2);
const LIVING = process.argv[3] !== 'off';
const app = appWorldContent();
const setup = generation.createSetup({ seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
const games: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });
const { systems, schedule } = bindSystems(world, { games, content: app, recruiting: true, livingWorld: LIVING });
const ms: Record<string, number> = {};
const timed = Object.fromEntries(Object.entries(systems).map(([k, h]) => [k, (ctx: Parameters<loop.StepHandler>[0]) => { const t = performance.now(); const r = h(ctx); ms[k] = (ms[k] ?? 0) + performance.now() - t; return r; }])) as unknown as loop.WorldSystems;
const t0 = performance.now();
for (let s = 0; s < SEASONS; s++) {
  loop.runSeason(world, timed, schedule);
  const heap = Math.round(process.memoryUsage().heapUsed / 1e6);
  console.log(JSON.stringify({ season: s + 1, totalS: Math.round((performance.now() - t0) / 100) / 10, heapMB: heap, logRows: world.log.nextId, people: world.people.size }));
}
console.log(Object.entries(ms).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}ms`).join('\n'));
