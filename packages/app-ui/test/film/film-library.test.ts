// The league film library (Marlon 2026-11-30: film of every game played in the save, league-wide): the save's film
// catalogue listed a season at a time, each game opened by replaying it into a film room of its own.
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { season as seasons } from '@gm/world';
import { play, weekLoop } from '@gm/app-services';
import { buildRoutes } from '../../src/routes.ts';
import { filmSources, librarySource } from '../../src/app-root/sources/index.ts';
import { FilmViewer, LibraryList } from '../../src/screens/film/index.ts';
import type { ScreenProps } from '../../src/shell/index.ts';

const STRIP = { primary: '#123456', alternate: '#abcdef' };
const props = (view: Record<string, string> = {}): ScreenProps => ({
  screen: {} as never, location: { screenId: 'x', params: {}, view } as never, readOnly: false, navigate: () => undefined, setView: () => undefined,
});

/** A history game (placeholder rosters) as the catalogue files it. */
function historyEntry(gameId: number, week: number, teamIds: readonly [number, number], resolver: seasons.RealResolver = seasons.DEFAULT_REAL_RESOLVER): play.CatalogueGame {
  const seedHex = '00000000c0ffee0' + gameId.toString(16);
  const core = seasons.createRealGameCore('pro_2026', { resolver });
  const res = core.simulate(seasons.historyGameInput(core, gameId, seedHex));
  const req = { game: { gameId, homeTeamId: teamIds[0], awayTeamId: teamIds[1] }, seasonYear: 2026, week, seedHex, ruleSetId: 'pro_2026' };
  return play.catalogueEntry(req, { homePoints: res.final.score[0], awayPoints: res.final.score[1] }, resolver);
}

describe('league film library', () => {
  it('lists the catalogue by season with team names and opens a game on film', async () => {
    const cat = new play.FilmCatalogue(play.memoryShelf());
    const a = historyEntry(3, 1, [10, 20]);
    cat.add([a, { ...historyEntry(4, 2, [30, 10]), engine: 'older engine' }]);
    await cat.flush();
    const lib = librarySource(cat, (id) => `Club ${id}`);
    expect(await lib.seasons()).toEqual([2026]);
    const rows = await lib.rows(2026);
    expect(rows.map((r) => [r.gameId, r.week, r.home, r.away, r.replayable])).toEqual([[3, 1, 'Club 10', 'Club 20', true], [4, 2, 'Club 30', 'Club 10', false]]);

    const list = renderToStaticMarkup(createElement(LibraryList, { seasons: [2026], season: 2026, rows, team: '', onTeam: () => undefined, onPick: () => undefined }));
    expect(list).toMatch(/data-watch-game="3"/);
    expect(list).toMatch(/Score only \(older engine\)/);
    expect(list).toContain(`Club 20</td><td>Club 10</td><td>${a.score[1]}-${a.score[0]}`);
    const filtered = renderToStaticMarkup(createElement(LibraryList, { seasons: [2026], season: 2026, rows, team: 'club 30', onTeam: () => undefined, onPick: () => undefined }));
    expect(filtered).not.toMatch(/data-library-game="3"/);
    expect(filtered).toMatch(/data-library-game="4"/);
    const empty = renderToStaticMarkup(createElement(LibraryList, { seasons: [], season: null, rows: null, team: '', onTeam: () => undefined, onPick: () => undefined }));
    expect(empty).toMatch(/No league film yet/);

    const film = await lib.open(2026, 3);
    if ('book' in film) throw new Error('a tick game opens on film');
    expect(film.playIds.length).toBeGreaterThan(100);
    expect(film.source.play(film.playIds[0]!).record.gameId).toBe(3);
    // Every play carries its play-by-play line; the kickoff reads as a kick, not "kickoff, 0 yd".
    const lines = film.playIds.map((id) => film.source.play(id).record.line ?? '');
    expect(lines.every((l) => l.length > 0)).toBe(true);
    expect(lines[0]).toMatch(/kicks off/);
    // The viewer has buttons for the previous and next play and a list of every play (2026-12-01).
    const viewer = renderToStaticMarkup(createElement(FilmViewer, { source: film.source, playIds: film.playIds, geometry: film.geometry, home: STRIP, away: STRIP, room: 'league' }));
    expect(viewer).toMatch(/data-film-next/);
    expect(viewer).toMatch(/data-film-prev[^>]*disabled/);
    expect(viewer.split('data-film-plays')[1]!.split('</select>')[0]!.match(/<option /g)?.length).toBe(film.playIds.length);
    expect(viewer).not.toMatch(/\(us\)|our call/);
    await expect(lib.open(2026, 99)).rejects.toThrow(/no game 99/);

    // The route mounts only with a save's catalogue.
    const room = new weekLoop.SeatFilmRoom(10, '00ff00ff00ff00ff');
    const view = { geometry: null, home: STRIP, away: STRIP };
    expect(buildRoutes(filmSources(room, view, (id) => `Club ${id}`))['film.library']).toBeUndefined();
    const routes = buildRoutes(filmSources(room, view, (id) => `Club ${id}`, undefined, lib));
    expect(renderToStaticMarkup(routes['film.library']!.render(props({ season: '2026', game: '3' })) as never)).toMatch(/Putting the game back on film/);
  }, 300_000);

  it('opens a played-past game (reference resolver, no paths) at once as its play-by-play, once', async () => {
    const cat = new play.FilmCatalogue(play.memoryShelf());
    cat.add([historyEntry(7, 0, [17, 3], 'reference')]);
    await cat.flush();
    const lib = librarySource(cat, (id) => `Club ${id}`);
    const [row] = await lib.rows(2026);
    expect(row!.replayable).toBe(true);
    expect(row!.drawn).toBe(false);
    const list = renderToStaticMarkup(createElement(LibraryList, { seasons: [2026], season: 2026, rows: [row!], team: '', onTeam: () => undefined, onPick: () => undefined }));
    expect(list).toMatch(/data-watch-game="7">Play-by-play</);
    const t0 = performance.now();
    const first = lib.open(2026, 7);
    const opened = await first;
    expect(performance.now() - t0).toBeLessThan(5000);
    if (!('book' in opened)) throw new Error('a reference game opens as its play-by-play');
    expect(opened.book.length).toBeGreaterThan(100);
    expect(opened.book.every((l) => l.text.length > 0 && /^Club (17|3)$/.test(l.ball) && !/offense|defense/.test(l.text) && /^\d+:\d\d$/.test(l.clock))).toBe(true);
    // A redraw rebuilds the source; the open is kept per catalogue, so it is the same promise, not a second replay.
    expect(librarySource(cat, (id) => `Club ${id}`).open(2026, 7)).toBe(first);
  }, 120_000);

  it("marks the user's own games in the list", () => {
    const rows = [{ gameId: 5, week: 1, home: 'Club 10', away: 'Club 20', score: [21, 17] as const, replayable: true, mine: true }, { gameId: 6, week: 1, home: 'Club 30', away: 'Club 40', score: [3, 0] as const, replayable: true }];
    const list = renderToStaticMarkup(createElement(LibraryList, { seasons: [2026], season: 2026, rows, team: '', onTeam: () => undefined, onPick: () => undefined }));
    expect(list.match(/data-library-mine/g)?.length).toBe(1);
    expect(list).toMatch(/your game/);
  });
});
