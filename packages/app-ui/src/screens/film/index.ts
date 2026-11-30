// G-63 film screens (N1, O2.6): the play viewer, cut-ups, grades and tagging, and the save's league film library. `filmRoutes` is the route
// entry the integrator adds to the shell's route table (CR-G63-2).
import { createElement } from 'react';
import type { RouteTable } from '../../shell/index.ts';
import type { FieldGeometryLike, TeamColours } from '../../field-view/index.ts';
import { FilmViewer } from './FilmViewer.tsx';
import { CutUpsScreen } from './CutUpsScreen.tsx';
import { GradesScreen } from './GradesScreen.tsx';
import { TaggingScreen } from './TaggingScreen.tsx';
import { LibraryScreen } from './LibraryScreen.tsx';
import type { FilmLibrarySource, FilmScreenSource } from './types.ts';

export * from './types.ts';
export { FilmViewer, type FilmViewerProps } from './FilmViewer.tsx';
export { CutUpsScreen } from './CutUpsScreen.tsx';
export { GradesScreen, SCALES } from './GradesScreen.tsx';
export { TaggingScreen, CAUSE_TAGS } from './TaggingScreen.tsx';
export { LibraryScreen, LibraryList, type LibraryScreenProps, type LibraryListProps } from './LibraryScreen.tsx';
export { FilmTransport, ReelCursor, markers, FILM_SPEEDS, type Marker, type MarkerKind, type FilmSpeed } from './transport.ts';
export { VIEW_FRAMING, ViewMemory, FILM_VIEWS, type FilmView } from './views.ts';
export { buildOverlays, drawOverlays, OVERLAY_LAYERS, OVERLAY_KEYS, LEGEND, type OverlayLayer, type OverlayShape, type OverlayInput } from './overlays.ts';
export { toFilmPlay, fromBase64 } from './wire.ts';
export * from './presentation/index.ts';

export interface FilmRouteContext {
  readonly source: FilmScreenSource;
  /** Field of the club's games; null until a game is on film (the viewer then lists nothing to watch). */
  readonly geometry: FieldGeometryLike | null;
  readonly home: TeamColours;
  readonly away: TeamColours;
  /** The save's league film catalogue (every game played in the save); absent: no save is open. */
  readonly library?: FilmLibrarySource;
}

/** The viewer's opening list: each game on film, to watch whole or from its plays. */
function GamePicker({ source, onWatch }: { source: FilmScreenSource; onWatch: (ids: readonly string[]) => void }) {
  const games = source.games?.() ?? [];
  if (!games.length) return createElement('p', { className: 'gm-line', 'data-film-empty': true }, 'No games on film yet. Each game your team plays is filed here after the final whistle; pick plays from tagging or a cut-up to watch.');
  return createElement('section', { 'aria-label': 'Games on film' },
    createElement('h2', null, 'Games on film'),
    createElement('ul', null, ...games.map((g) => createElement('li', { key: g.gameId },
      `Game ${g.gameId} vs ${g.opponent}, ${g.plays} plays `,
      createElement('button', { type: 'button', 'data-watch-game': g.gameId, onClick: () => onWatch(source.list(JSON.stringify({ gameIds: [g.gameId] })).rows.map((r) => r.playId)) }, 'Watch the game'),
    ))));
}

/** Route entries for the film hub's screens (shell registry ids film.viewer, film.cutups, film.grades, film.tagging, film.library). */
export function filmRoutes(ctx: FilmRouteContext): RouteTable {
  const watch = (p: { navigate(path: string): void }) => (ids: readonly string[]) => p.navigate(`/film/viewer?plays=${ids.join(',')}`);
  const library = ctx.library;
  return {
    ...(library ? { 'film.library': { render: (p) => {
      const season = p.location.view.season ? Number(p.location.view.season) : null;
      const game = p.location.view.game ? Number(p.location.view.game) : null;
      return createElement(LibraryScreen, {
        library, season, gameId: game, home: ctx.home, away: ctx.away,
        onPick: (s, g) => p.setView(g === null ? { season: String(s) } : { season: String(s), game: String(g) }),
      });
    } } } : {}),
    'film.viewer': { render: (p) => {
      const ids = (p.location.view.plays ?? '').split(',').filter(Boolean);
      return ids.length && ctx.geometry
        ? createElement(FilmViewer, { source: ctx.source, playIds: ids, geometry: ctx.geometry, home: ctx.home, away: ctx.away, room: p.location.view.room ?? 'team' })
        : createElement(GamePicker, { source: ctx.source, onWatch: watch(p) });
    } },
    'film.cutups': { render: (p) => createElement(CutUpsScreen, { source: ctx.source, onWatch: watch(p) }) },
    'film.grades': { render: (p) => createElement(GradesScreen, {
      source: ctx.source, gameId: Number(p.location.view.game ?? -1), personId: Number(p.location.view.player ?? -1),
      onPick: (game, player) => p.setView({ ...p.location.view, game: String(game), player: String(player) }),
    }) },
    'film.tagging': { render: (p) => createElement(TaggingScreen, {
      source: ctx.source, filter: p.location.view.filter ?? '{}', onOpen: (id) => p.navigate(`/film/viewer?plays=${id}`),
      onFilter: (filter) => p.setView({ ...p.location.view, filter }), onWatch: watch(p),
    }) },
  };
}
