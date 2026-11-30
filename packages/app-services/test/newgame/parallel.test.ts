// The played past on helper workers (newgame/parallel.ts): the pooled games and development years are the
// in-place ones, byte for byte, so a pooled history is the same world (J13.3.2, Q1.3.1).
import { afterAll, describe, expect, it } from 'vitest';
import { Worker } from 'node:worker_threads';
import { canonicalBytes } from '@gm/engine-core';
import { generation, loop, season, turnover } from '@gm/world';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { createPastRunner, startPastPool, type HelperWorker, type PastPool } from '../../src/newgame/parallel.ts';

const hex = (v: unknown): string => Buffer.from(canonicalBytes(v)).toString('hex');
const spawn = (): HelperWorker => {
  const w = new Worker(new URL('./past-helper.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
  const h: HelperWorker = { postMessage: (m) => w.postMessage(m), onmessage: null, terminate: () => { void w.terminate(); } };
  w.on('message', (m) => h.onmessage?.({ data: m }));
  w.unref();
  return h;
};
let pool: PastPool | null = null;
afterAll(() => { pool?.dispose(); });

describe('played past pool', () => {
  it('plays history games and development years exactly as in place', async () => {
    pool = await startPastPool(spawn, 2, { startMs: 120_000, devChunk: 16 });
    expect(pool).not.toBeNull();
    const app = appWorldContent();
    const setup = generation.createSetup({ seedHex: '00000000000a11ce', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2025 });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, hometown: app.hometown, seedStep: 0, ...worldLogInput() });
    // Games: the first two competitions' rule sets, a dozen game ids each, against the history port in place.
    const port = season.historyGamePort({ resolver: 'reference' });
    const reqs = world.competitions.slice(0, 2).flatMap((c) => Array.from({ length: 12 }, (_, i) => ({
      game: { gameId: 100 + i, competitionId: c.id, homeTeamId: 0, awayTeamId: 0, week: 0, kind: 'regular', title: false },
      seasonYear: 2025, week: 0, seedHex: (0x1000 + i).toString(16).padStart(16, '0'), ruleSetId: c.ruleSetId, tier: 1, world,
    }))) as unknown as loop.GameRequest[];
    expect(hex(pool!.gamesBatch(reqs))).toBe(hex(reqs.map(port)));
    // Development: 60 players' years, in chunks of 16 across the helpers and the caller.
    const ids = [...world.people.keys()].filter((id) => world.people.get(id)!.playing).slice(0, 60);
    const jobs = ids.map((id) => {
      const p = world.people.get(id)!;
      return {
        personId: id, season: 2025, seed: { hi: world.seed.hi, lo: world.seed.lo }, position: p.playing!.position, ageYears: 2026 - p.birthDate.seasonYear,
        playing: p.playing!, facets: p.traitBlock.facets, role: 'starter' as const,
      };
    }) as Parameters<NonNullable<turnover.TurnoverBinding['developBatch']>>[0];
    const local = createPastRunner();
    expect(hex(pool!.developBatch(jobs))).toBe(hex(local({ kind: 'dev', chunk: jobs })));
  }, 300_000);
});
