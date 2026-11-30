// The seat's league in the save's film catalogue (Marlon 2026-11-30: film of every game played in a save). The
// season session plays the seat's competition, so its games are filed from there: every other club's game as its
// fixture and teams (replayed whole), the user's own game as its records and what the resolver took at each snap
// (each play resolved again on open to draw its paths). A play that does not resolve to its record is never shown.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { snapshot } from '@gm/store';
import { CareerYear, FilmCatalogue, decodePart, encodePart, memoryShelf, replayGame, seatDepthOf, type CatalogueGame } from '../../src/play/index.ts';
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
/** TEST DOUBLE for the world's own games (not a result model). */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function seatWeek(): { entries: CatalogueGame[]; seatTeamId: number; outcome: readonly number[] } {
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex: '00000000c0ffee01', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
  const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
  const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
  const sp = y.season;
  // The app's path: the staff run the seat's game from the depth chart (the staff session, not the all-AI input).
  sp.setDepthChart(seatDepthOf(world, seat));
  while (sp.nextSeatGame() === null) y.delegateWeek();
  y.takeFilm();
  const o = sp.delegateGame();
  return { entries: y.takeFilm(), seatTeamId: seat, outcome: o.points };
}

describe('the seat league in the film catalogue', () => {
  it('files every game of the step, the user\'s own game with its snaps, and replays both kinds', async () => {
    const { entries, seatTeamId, outcome } = seatWeek();
    const mine = entries.filter((e) => e.seat);
    const others = entries.filter((e) => !e.seat);
    expect(mine.length).toBe(1);
    expect(others.length).toBeGreaterThan(5);
    expect(new Set(entries.map((e) => e.gameId)).size).toBe(entries.length);
    for (const e of entries) expect(e.league).toBeDefined();

    const g = mine[0]!;
    expect(g.teamIds).toContain(seatTeamId);
    expect(g.score).toEqual([outcome[0], outcome[1]]);
    expect(g.seat!.takes.filter((k) => k !== null).length).toBeGreaterThan(100);

    // Through the shelf and back: the same entries, each distinct player stored once.
    const cat = new FilmCatalogue(memoryShelf());
    cat.add(entries);
    await cat.flush();
    const rows = await cat.rows(g.seasonYear);
    expect(rows.filter((r) => r.kind === 'seat').map((r) => r.gameId)).toEqual([g.gameId]);
    const back = (await cat.game(g.seasonYear, g.gameId))!;
    expect(back).toEqual(g);
    expect(decodePart(encodePart(entries))).toEqual(JSON.parse(JSON.stringify(entries)));

    // Stored size of the user's game (the file header quotes it).
    const bytes = (await snapshot.defaultCodec().encode(encodePart([g]))).length;
    console.log(`seat game stored: ${(bytes / 1024).toFixed(1)} KB, ${g.seat!.records.length} records; step ${entries.length} games ${((await snapshot.defaultCodec().encode(encodePart(entries))).length / 1024).toFixed(1)} KB`);
    expect(bytes).toBeLessThan(400 * 1024);
    // The user's game: every play resolves to its record again, with its paths drawn.
    const r = replayGame(back);
    expect(r.score).toEqual(g.score);
    const drawn = r.records.filter((x) => r.trajectory(x.situation.playNumber) !== null).length;
    expect(drawn).toBeGreaterThan(100);
    expect(r.records.every((x) => x.truth !== undefined && Array.isArray(x.deltas))).toBe(true);
    // A record that is not what the play resolved to is never shown as this game.
    const i = back.seat!.records.findIndex((x) => 'check' in x);
    expect(i).toBeGreaterThanOrEqual(0);
    const bad = back.seat!.records.map((x, j) => (j === i ? { ...x, check: '00000000' } : x));
    expect(() => replayGame({ ...back, seat: { ...back.seat!, records: bad } })).toThrow(/does not resolve/);

    // Another club's game of the same step replays whole to its score.
    const other = others[0]!;
    const o = replayGame(other);
    expect(o.score).toEqual(other.score);
    expect(o.records.some((x) => o.trajectory(x.situation.playNumber) !== null)).toBe(true);
  }, 600_000);
});
