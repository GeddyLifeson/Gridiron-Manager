// The film hub's statistics screen (N2.6.1, G-71) on the season the career is playing: the league strength
// table fitted on every final game of this season, with each team's games one click away. The fit is
// @gm/models `strength.strengthView`, the same one the world's coach-turnover pass refits every winter
// (world turnover/coaches.ts), so the numbers the user reads are the public ones.
//
// Inputs are public results only (scores, home and away, neutral site), as K9.1.1 allows any club.
// The home-advantage prior is the league rule key `analytics.home_advantage_pts` (pro 1.8 points, F-film-0005;
// college 2.5, F-film-0006), read from the season's league rules as the world pass reads it; the fit starts there
// and learns the season's own home edge from the games. A host may pass another prior.
//
// Not here yet: the access, decision chart and tracking tabs read the user's analytics staff, the game plan's
// chart and practice load (N2.5, N2.7); the career's staff are placeholders, so those tabs show their
// waiting line.
import { DMATH } from '@gm/engine-core';
import { strength } from '@gm/models';
import type { SeasonPlay } from '../play/season-session.ts';

/** The one competition a season plays (the strength view groups rows by competition). */
const SEASON_COMPETITION = 0;

export interface FilmStatisticsOptions {
  /** Overrides the season's league rule `analytics.home_advantage_pts`. */
  readonly homeAdvantagePrior?: number;
}

/** The league strength table of the season so far; empty rows before the first final game. */
export function filmStatistics(sp: SeasonPlay, o: FilmStatisticsOptions = {}): { readonly strength: strength.StrengthView } {
  const seasonYear = sp.options.seasonYear;
  // Every team in the standings and every opponent they played (a college schedule has teams outside the league).
  const ids = new Set(sp.today().standings.map((r) => r.teamId));
  for (const g of sp.state.games) { ids.add(g.fixture.home); ids.add(g.fixture.away); }
  const teams = [...ids].sort((a, b) => a - b).map((id) => ({ id, competitionId: SEASON_COMPETITION, identity: { name: sp.nameOf(id), abbreviation: '' } }));
  const games = sp.state.games.map((g) => ({
    id: g.fixture.gameId, competitionId: SEASON_COMPETITION, seasonYear, week: g.fixture.week,
    teamIds: [g.fixture.home, g.fixture.away] as const, neutralSite: g.fixture.neutralSite, phase: g.fixture.phase,
    status: 'final', finalScore: g.outcome.points,
  }));
  const rule = sp.built.spec.leagueRules['analytics.home_advantage_pts'];
  const prior = o.homeAdvantagePrior ?? (typeof rule === 'number' ? rule : 0);
  if (!games.length) return { strength: { competitionId: SEASON_COMPETITION, seasonYear, homeAdvantage: prior, homeAdvantageSe: 0, teams: [] } };
  return { strength: strength.strengthView(games, teams, SEASON_COMPETITION, seasonYear, prior, DMATH) };
}
