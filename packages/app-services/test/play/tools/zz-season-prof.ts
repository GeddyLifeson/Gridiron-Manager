// Times each world step of new-game history seasons (bindDraft's binding, real reference games).
// Run from packages/app-services: node --import tsx test/play/tools/zz-season-prof.ts [seasons] [size]
import { generation, loop, season } from '@gm/world';
import { appWorldContent } from '../../../src/newgame/content.ts';
import { worldLogInput } from '../../../src/newgame/event-types.ts';
import { bindSystems } from '../../../src/newgame/binding.ts';
import { startPastPool, type HelperWorker } from '../../../src/newgame/parallel.ts';
import { Worker } from 'node:worker_threads';


const SEASONS = Number(process.argv[2] ?? 2);
const SIZE = (process.argv[3] ?? 'small') as generation.SizePreset;
const app = appWorldContent();
const setup = generation.createSetup({ seedHex: '00000000000a11ce', size: SIZE, historySeasons: SEASONS, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 - SEASONS });
const world = loop.createWorld({ setup, content: app.content, names: app.names, hometown: app.hometown, seedStep: 0, ...worldLogInput(), foundingCurves: generation.defaultFoundingCurves(), lostClubs: { fraction: 1 } });
const games = season.historyGamePort({ resolver: 'reference' });
const POOL = Number(process.env.POOL ?? 0);
const spawn = (): HelperWorker => {
  const w = new Worker(new URL('../../newgame/past-helper.ts', import.meta.url), { execArgv: ['--import', 'tsx'], resourceLimits: { maxYoungGenerationSizeMb: 64 } });
  const h: HelperWorker = { postMessage: (m) => w.postMessage(m), onmessage: null, terminate: () => { void w.terminate(); } };
  w.on('message', (m) => h.onmessage?.({ data: m }));
  w.unref();
  return h;
};
const pool = POOL > 0 ? await startPastPool(spawn, POOL, { startMs: 120_000 }) : null;
if (POOL > 0 && !pool) throw new Error('pool did not start');
const { systems, schedule } = bindSystems(world, { games, content: app, livingWorld: true, ...(pool ? { gamesBatch: pool.gamesBatch, developBatch: pool.developBatch } : {}) });
const ms: Record<string, number> = {};
const timed = Object.fromEntries(Object.entries(systems).map(([k, h]) => [k, (ctx: Parameters<loop.StepHandler>[0]) => { const t = performance.now(); const r = h(ctx); ms[k] = (ms[k] ?? 0) + performance.now() - t; return r; }])) as unknown as loop.WorldSystems;
const t0 = performance.now();
let last = t0;
for (let s = 0; s < SEASONS; s++) {
  loop.runSeason(world, timed, schedule);
  const now = performance.now();
  console.log(JSON.stringify({ season: s + 1, seasonS: Math.round((now - last) / 100) / 10, totalS: Math.round((now - t0) / 100) / 10, heapMB: Math.round(process.memoryUsage().heapUsed / 1e6), people: world.people.size }));
  last = now;
}
if (process.env.HASH) console.log('worldHash', loop.worldHash(world));
console.log(Object.entries(ms).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${Math.round(v)}ms`).join('\n'));
pool?.dispose();
