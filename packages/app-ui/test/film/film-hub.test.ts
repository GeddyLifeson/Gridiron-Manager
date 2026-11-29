// The film hub screens on the career's film room (film hub build): every screen renders with nothing on film,
// and once a game is filed each screen shows its pickers and the buttons that act on the room.
import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { season as seasons } from '@gm/world';
import { field } from '@gm/engine-core';
import { weekLoop } from '@gm/app-services';
import type { TrajectoryRecord } from '@gm/schema';
import { buildRoutes } from '../../src/routes.ts';
import { filmSources } from '../../src/app-root/sources/index.ts';
import type { ScreenProps } from '../../src/shell/index.ts';

const PATH: TrajectoryRecord = { formatVersion: 0, firstTick: 0, tickCount: 3, buffer: new Uint8Array([1, 2, 3]) };
const STRIP = { primary: '#123456', alternate: '#abcdef' };
const props = (view: Record<string, string> = {}): ScreenProps => ({
  screen: {} as never, location: { screenId: 'x', params: {}, view } as never, readOnly: false, navigate: () => undefined, setView: () => undefined,
});
const html = (routes: ReturnType<typeof buildRoutes>, id: string, view: Record<string, string> = {}) => renderToStaticMarkup(routes[id]!.render(props(view)) as never);

describe('film hub screens', () => {
  it('render an empty film room with the reason, then the filed game with its pickers and buttons', () => {
    const room = new weekLoop.SeatFilmRoom(3, '00ff00ff00ff00ff');
    const view = { geometry: null, home: STRIP, away: STRIP };
    const empty = buildRoutes(filmSources(room, view, (id) => `Team ${id}`));
    expect(html(empty, 'film.viewer')).toMatch(/No games on film yet/);
    expect(html(empty, 'film.tagging')).toMatch(/No games on film yet/);
    expect(html(empty, 'film.grades')).toMatch(/No games on film yet/);
    const cut = html(empty, 'film.cutups');
    expect(cut).toMatch(/No reels yet/);
    expect(cut).toMatch(/data-build-reel="early_downs"/);

    const game = seasons.createRealGameCore('pro_2026');
    const fixture = { gameId: 11, week: 1, phase: 'regular' as const, home: 3, away: 9, neutralSite: false, conferenceGame: false, dayIndex: null, kickoffMinute: null, postKey: null };
    const input = seasons.fixtureInput(game, fixture, '00ff00ff00ff00ff');
    const res = game.simulate(input);
    const geometry = field.fieldGeometry(game.rules);
    room.file({ records: res.records, geometry, params: game.params, input, trajectory: () => PATH, teams: [3, 9] });
    const full = buildRoutes(filmSources(room, { ...view, geometry }, (id) => `Team ${id}`));
    const picker = html(full, 'film.viewer');
    expect(picker).toMatch(/Game 11 vs Team 9/);
    expect(picker).toMatch(/data-watch-game="11"/);
    const tag = html(full, 'film.tagging');
    expect(tag).toMatch(/data-film-game/);
    expect(tag).toMatch(/data-film-save-reel/);
    expect(tag).toMatch(/data-film-watch/);
    const grades = html(full, 'film.grades');
    expect(grades).toMatch(/data-grade-player/);
    expect(grades).toMatch(/Graded by the position coach/);
    expect(grades).toMatch(/Accept/);
  }, 120_000);
});
