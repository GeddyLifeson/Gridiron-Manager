// Film hub sources (item 2d, film hub build): the film viewer, cut-ups, grades and tagging screens (N1, G-63) on
// the seat's own film room, which holds every game the club played, on the console or run by the staff, with
// the plays the resolver drew and the staff's grades and correction list. The screens mount from the start of
// the career: before the first game they say no game is on film yet. The statistics screen (N2.6.1) reads the
// league strength table of the season so far.
import { weekLoop, type play } from '@gm/app-services';
import type { RouteSources } from '../../routes.ts';
import type { ScreenProps } from '../../shell/index.ts';

// The film route context through the route table's own type: only the film screens import the film package.
type FilmRouteContext = NonNullable<RouteSources['film']>;
type FilmScreenSource = FilmRouteContext['source'];
type AnalyticsData = ReturnType<NonNullable<RouteSources['analytics']>['load']>;

export interface FilmView {
  readonly geometry: FilmRouteContext['geometry'];
  readonly home: FilmRouteContext['home'];
  readonly away: FilmRouteContext['away'];
}

export function filmSources(room: weekLoop.SeatFilmRoom, view: FilmView, nameOf: (teamId: number) => string, onChange?: () => void): Pick<RouteSources, 'film'> {
  // The read-model data fits the film screens' structural copies (the film package's types, CR-G63-2).
  const source: FilmScreenSource = {
    play: (id) => room.play(id), list: (f) => room.list(f), sheet: (g, p, s) => room.sheet(g, p, s),
    corrections: (g) => room.corrections(g), cutups: () => room.cutups(), send: (t, p) => { room.send(t, p); onChange?.(); },
    games: () => room.filmGames().map((g) => ({ gameId: g.gameId, opponent: nameOf(g.opponentId), plays: g.plays })),
    players: (g) => room.gradedPlayers(g),
    reel: (id) => { const n = room.makeReel(id); onChange?.(); return n; },
    correctionStatus: (g, id, fix) => {
      const t = room.taughtOf(g, id);
      if (t) return `carried out in ${t.how === 'meeting' ? 'a meeting' : 'practice'}, season ${t.season} week ${t.week}`;
      const place = weekLoop.fixPlace(fix as weekLoop.WeekCorrection['fix']);
      if (place === 'coach') return 'for your game plan';
      return `waiting for the next ${place === 'meeting' ? 'meeting' : place === 'walkthrough' ? 'walkthrough' : 'individual period of practice'}`;
    },
  };
  return { film: { ...view, source } };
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
