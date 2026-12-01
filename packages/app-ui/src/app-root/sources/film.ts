// Film hub sources (item 2d, film hub build): the film viewer, cut-ups, grades and tagging screens (N1, G-63) on
// the seat's own film room, which holds every game the club played, on the console or run by the staff, with
// the plays the resolver drew and the staff's grades and correction list. The screens mount from the start of
// the career: before the first game they say no game is on film yet. The statistics screen (N2.6.1) reads the
// league strength table of the season so far.
import { play, weekLoop } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { ScreenProps } from '../../shell/index.ts';

// The film route context through the route table's own type: only the film screens import the film package.
type FilmRouteContext = NonNullable<RouteSources['film']>;
type FilmScreenSource = FilmRouteContext['source'];
type FilmLibrarySource = NonNullable<FilmRouteContext['library']>;
type AnalyticsData = ReturnType<NonNullable<RouteSources['analytics']>['load']>;

export interface FilmView {
  readonly geometry: FilmRouteContext['geometry'];
  readonly home: FilmRouteContext['home'];
  readonly away: FilmRouteContext['away'];
}

export function filmSources(room: weekLoop.SeatFilmRoom, view: FilmView, nameOf: (teamId: number) => string, onChange?: () => void, library?: FilmLibrarySource, personName?: (personId: number) => string | null): Pick<RouteSources, 'film'> {
  // The read-model data fits the film screens' structural copies (the film package's types, CR-G63-2).
  const source: FilmScreenSource = {
    play: (id) => room.play(id), list: (f) => room.list(f), sheet: (g, p, s) => room.sheet(g, p, s),
    corrections: (g) => room.corrections(g), cutups: () => room.cutups(), send: (t, p) => { room.send(t, p); onChange?.(); },
    games: () => room.filmGames().map((g) => ({ gameId: g.gameId, opponent: nameOf(g.opponentId), plays: g.plays })),
    players: (g) => room.gradedPlayers(g),
    reel: (id) => { const n = room.makeReel(id); onChange?.(); return n; },
    ...(personName ? { personName } : {}),
  };
  return { film: { ...view, source, ...(library ? { library } : {}) } };
}

/**
 * The statistics screen: the season's strength table. A team's games open in film tagging on the plays that team
 * was on the field for: the club's own film holds its games and the games it played against that team.
 */
export function statisticsSources(sp: play.SeasonPlay): Pick<RouteSources, 'analytics'> {
  return {
    analytics: {
      load: (): AnalyticsData => weekLoop.filmStatistics(sp) as unknown as AnalyticsData,
      openGames: (p: ScreenProps, teamId: number) => p.navigate(`/film/tagging?filter=${encodeURIComponent(JSON.stringify({ teamId }))}`),
    },
  };
}

/**
 * The league film library (film.library) on the save's film catalogue: every game played in the save, the chosen
 * history and the user's own games included (Marlon 2026-11-30). A game opens by replaying it on this engine into a
 * film room of its own (the home club's view), so the seat's room and its grades are never touched. A game the
 * history resolver played drew no paths, so it opens as its play-by-play. `nameOf` takes a world team id (the
 * catalogue's ids).
 *
 * Opens are kept per catalogue (not per source object: the career rebuilds its route sources on every redraw), so a
 * redraw while a game opens, or opening it again, never replays it twice (2026-12-01: an open dropped by a redraw
 * left the screen on its loading line).
 */
type LibraryOpen = ReturnType<FilmLibrarySource['open']>;
const OPENS_KEPT = 6;
const opens = new WeakMap<play.FilmCatalogue, Map<string, LibraryOpen>>();

export function librarySource(catalogue: play.FilmCatalogue, nameOf: (teamId: number) => string, personName?: (personId: number) => string | null): FilmLibrarySource {
  const kept = opens.get(catalogue) ?? new Map<string, LibraryOpen>();
  opens.set(catalogue, kept);
  const openGame = async (season: number, gameId: number): Promise<Awaited<LibraryOpen>> => {
    const g = await catalogue.game(season, gameId);
    if (!g) throw new Error(`no game ${gameId} in the ${season} film`);
    const r = play.replayGame(g);
    if (!play.drawsPaths(g)) return { book: play.playBook(r, (side) => nameOf(g.teamIds[side])) };
    const room = new weekLoop.SeatFilmRoom(g.teamIds[0], g.seedHex);
    room.season = season;
    room.file({ records: r.records, geometry: r.geometry, params: r.params, input: r.input, trajectory: (n) => r.trajectory(n), teams: g.teamIds });
    if (!room.geometry) throw new Error(`game ${gameId} of ${season} has no plays on film`);
    const source: FilmScreenSource = {
      play: (id) => room.play(id), list: (f) => room.list(f), sheet: (gm, p, sc) => room.sheet(gm, p, sc),
      corrections: (gm) => room.corrections(gm), cutups: () => room.cutups(), send: (t, p) => room.send(t, p),
      ...(personName ? { personName } : {}),
    };
    return { source, playIds: source.list(JSON.stringify({ gameIds: [gameId] })).rows.map((x) => x.playId), geometry: room.geometry };
  };
  return {
    seasons: () => catalogue.seasons(),
    rows: async (season) => (await catalogue.rows(season)).map((r) => ({
      gameId: r.gameId, week: r.week, home: nameOf(r.teamIds[0]), away: nameOf(r.teamIds[1]), score: r.score,
      replayable: play.replayable(r), drawn: play.drawsPaths(r), ...(r.kind === 'seat' ? { mine: true } : {}),
    })),
    open: (season, gameId) => {
      const key = `${season}:${gameId}`;
      const have = kept.get(key);
      if (have) { kept.delete(key); kept.set(key, have); return have; }
      const p = openGame(season, gameId);
      kept.set(key, p);
      p.catch(() => kept.delete(key));
      while (kept.size > OPENS_KEPT) kept.delete(kept.keys().next().value!);
      return p;
    },
  };
}
