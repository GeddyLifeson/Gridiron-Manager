// The career year plays the world's own games of each week in the app's worker pool (X12.1, P2.1.2): the games a
// week asks for are exactly the ones played ahead (same game ids and seeds as the games step), so the world pass
// stores them without playing any game on the calling thread; and a world game job played by the worker's runner
// is the game the world loop's real port plays.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, createWorldGameRunner, type WeekPool, type WorldGameJob } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
}

describe('career year world games in the pool', () => {
  it('a worker-played world game is the game the real port plays', () => {
    const run = createWorldGameRunner();
    const port = seasons.historyGamePort();
    const job: WorldGameJob = { ruleSetId: 'college_2026', gameId: 7, seedHex: '0123456789abcdef' };
    const req = { game: { gameId: 7 }, seedHex: job.seedHex, ruleSetId: job.ruleSetId } as unknown as loop.GameRequest;
    expect(run(job)).toEqual(port(req));
  }, 300_000);

  it('the week stores the games played ahead and plays none in place', async () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, resolver: 'reference' });
    // TEST DOUBLE pool: season games are played in place (none asked of it here); every world game scores 77-0, a
    // score the real game does not make, so a row with any other score was played in place.
    const asked: WorldGameJob[] = [];
    const pool: WeekPool = {
      size: 1, dispose() {},
      run: () => Promise.resolve([]),
      runWorld: (jobs) => { asked.push(...jobs); return Promise.resolve(jobs.map(() => ({ homePoints: 77, awayPoints: 0, passPlays: 0, runPlays: 0 }))); },
    };
    const before = world.results.length;
    const week = world.week;
    // The season session's own step games are played in place by its port (the pool's `run` hands back nothing,
    // so the step plays them itself); only the world's week goes through the pool.
    y.season.onPrepare = null;
    await y.playWorldWeekIn(pool);
    y.season.advanceToGame();
    if (y.season.nextSeatGame()) y.season.delegateGame(); else y.season.advance();
    expect(world.week).toBe(week + 1);
    const rows = world.results.slice(before).filter((r) => r.competitionId !== y.seatCompetitionId);
    expect(asked.length).toBeGreaterThan(0);
    expect(rows.length).toBe(asked.length);
    expect(rows.every((r) => r.homePoints === 77 && r.awayPoints === 0)).toBe(true);
  }, 600_000);
});
