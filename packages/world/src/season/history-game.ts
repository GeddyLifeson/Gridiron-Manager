// The real game as the world loop's game port (X10.3.1 rule 3, A3.1.1 row 20): every game of a history run
// or of the off-screen week is played whole by the same engine the user's games use. Browser-safe, so the
// app's new-game screen runs the history with the same port the headless week pool runs in workers
// (headless week-pool/real-week.ts plays the identical function per job).
// PLACEHOLDER rosters, as in real-game.ts, unless the port is given `teamsOf` (gameday `worldTeamsOf`): then both
// clubs field their own people and the game reports its injuries to the world (D11 via the games step).
import { field } from '@gm/engine-core';
import { stats } from '@gm/engine-game';
import type { GameInput, SimTeam } from '@gm/schema';
import type { GamePlayed, GamePort, GameRequest } from '../loop/types.ts';
import { gameInjuries } from './gameday/injuries.ts';
import { homeSurfaceOf } from './gameday/venue.ts';
import { createRealGameCore, type RealGameCore, type RealGameOptions } from './real-game.ts';

/** A world game's own teams and field, beside the real game's placeholder input. */
export interface HistoryGameWorld { readonly teams: readonly [SimTeam, SimTeam]; readonly teamIds: readonly [number, number]; readonly surfaceType?: string }

/**
 * The input a history or world game plays from: the real game's input for its id and seed, with the clubs' own teams
 * and the home field where given. The film catalogue replays a game from the same input (app film-catalogue.ts).
 */
export function historyGameInput(core: RealGameCore, gameId: number, seedHex: string, world?: Omit<HistoryGameWorld, 'teamIds'>): GameInput {
  const base = core.input(gameId - 1, seedHex);
  // A world game is played on the home club's own field (J12 surface type; J10.6.1 surface term and ball bounces).
  return world
    ? { ...base, teams: world.teams as unknown as typeof base.teams, ...(world.surfaceType ? { environment: { ...base.environment, surfaceType: world.surfaceType } } : {}) }
    : base;
}

/** One played game reduced to what the loop stores: score and the counted pass and run plays. */
export function playHistoryGame(
  core: RealGameCore, statsModule: ReturnType<typeof stats.createStatsModule>, gameId: number, seedHex: string,
  world?: HistoryGameWorld,
): GamePlayed {
  const input = historyGameInput(core, gameId, seedHex, world);
  // Only the score and the play counts are kept, so the records are not hashed play by play (flow `hashPlays`).
  const result = core.simulate(input, undefined, { hashPlays: false });
  let passPlays = 0, runPlays = 0;
  for (let k = 0; k < result.records.length; k++) {
    const row = statsModule.playByPlay(result.records[k]!, result.records[k + 1] ?? null);
    if (row.noPlay || row.offenseKind === null) continue;
    if (row.dropback) passPlays++; else runPlays++;
  }
  const out = { homePoints: result.final.score[0], awayPoints: result.final.score[1], passPlays, runPlays };
  return world ? { ...out, injuries: gameInjuries(result.records, [world.teams[0].players, world.teams[1].players], world.teamIds) } : out;
}

export interface HistoryPortOptions extends RealGameOptions {
  /** Both clubs' game-day teams from world people (gameday `worldTeamsOf`), or null to play placeholders for that game. */
  readonly teamsOf?: (req: GameRequest) => readonly [SimTeam, SimTeam] | null;
}

/** The loop's game port over the real game, one engine per rule set, built on first use. */
export function historyGamePort(opts: HistoryPortOptions = {}): GamePort {
  const { teamsOf, ...gameOpts } = opts;
  const cores = new Map<string, { core: RealGameCore; stats: ReturnType<typeof stats.createStatsModule> }>();
  return (req: GameRequest): GamePlayed => {
    let e = cores.get(req.ruleSetId);
    if (!e) {
      const core = createRealGameCore(req.ruleSetId, gameOpts);
      e = { core, stats: stats.createStatsModule({ geometry: field.fieldGeometry(core.rules), params: core.params }) };
      cores.set(req.ruleSetId, e);
    }
    const teams = teamsOf?.(req) ?? null;
    if (!teams) return playHistoryGame(e.core, e.stats, req.game.gameId, req.seedHex);
    const surfaceType = homeSurfaceOf(req.world, req.game.homeTeamId);
    return playHistoryGame(e.core, e.stats, req.game.gameId, req.seedHex, { teams, teamIds: [req.game.homeTeamId, req.game.awayTeamId], ...(surfaceType ? { surfaceType } : {}) });
  };
}
