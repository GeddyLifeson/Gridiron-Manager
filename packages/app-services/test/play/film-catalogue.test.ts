// The save's league film catalogue (Marlon 2026-11-30: film of every game played in a save, kept per save). A world
// game keeps its input, not its film; opening it replays the game on the same engine, which must end on the same
// score with every play's path drawn. Parts sit on the save's shelf, a week per part, merged per season.
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons } from '@gm/world';
import { FilmCatalogue, catalogueEntry, decodePart, encodePart, engineOf, memoryShelf, replayGame, replayable, type CatalogueGame } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

function worldGame(): { entry: CatalogueGame; played: loop.GamePlayed } {
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex: '00000000c0ffee01', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
  const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  const pro = world.teams.filter((t) => world.rosters.get(t.id)?.length).slice(0, 2);
  const req = { game: { gameId: 7, homeTeamId: pro[0]!.id, awayTeamId: pro[1]!.id }, seasonYear: 2026, week: 3, seedHex: '00000000c0ffee07', ruleSetId: 'pro_2026', tier: 1, world } as unknown as loop.GameRequest;
  const teamsOf = seasons.gameday.worldTeamsOf();
  const played = seasons.historyGamePort({ teamsOf })(req);
  const teams = teamsOf(req);
  expect(teams).not.toBeNull();
  return { entry: catalogueEntry(req, played, seasons.DEFAULT_REAL_RESOLVER, teams, seasons.gameday.homeSurfaceOf(world, req.game.homeTeamId)), played };
}

describe('league film catalogue', () => {
  it('keeps a world game as its input and replays it into the same game with every path', async () => {
    const { entry, played } = worldGame();
    expect(entry.engine).toBe(engineOf('tick'));
    const shelf = memoryShelf();
    const cat = new FilmCatalogue(shelf);
    cat.add([entry, { ...entry, gameId: 8, week: 4, score: [0, 0] }]);
    expect(await cat.flush()).toBe(2);
    expect((await shelf.parts())).toEqual(['2026.w03', '2026.w04']);
    await cat.closeSeason(2026);
    expect(await shelf.parts()).toEqual(['2026.season']);
    expect(await cat.seasons()).toEqual([2026]);
    const rows = await cat.rows(2026);
    expect(rows.map((r) => [r.gameId, r.kind])).toEqual([[7, 'replay'], [8, 'replay']]);
    const back = (await cat.game(2026, 7))!;
    expect(back).toEqual(entry);
    expect(replayable(back)).toBe(true);

    const r = replayGame(back);
    expect(r.score).toEqual([played.homePoints, played.awayPoints]);
    expect(r.records.length).toBeGreaterThan(100);
    const scrimmage = r.records.find((x) => r.trajectory(x.situation.playNumber) !== null);
    expect(scrimmage).toBeDefined();
    // A wrong record is never shown as this game.
    expect(() => replayGame({ ...back, score: [back.score[0] + 1, back.score[1]] })).toThrow(/replays/);
    // Another engine's entry keeps its score but cannot be replayed.
    expect(replayable({ ...back, engine: 'older engine' })).toBe(false);
    expect(() => replayGame({ ...back, engine: 'older engine' })).toThrow(/played on/);
  }, 300_000);

  it('stores each distinct player once per part', () => {
    const { entry } = worldGame();
    const one = encodePart([entry]).length;
    // The same clubs again a week later: the second game costs only its own fields and game-day states.
    const two = encodePart([entry, { ...entry, gameId: 9, week: 5 }]).length;
    expect(two - one).toBeLessThan(one / 3);
    expect(decodePart(encodePart([entry]))).toEqual([entry]);
  }, 300_000);
});
