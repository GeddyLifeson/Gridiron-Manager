// The career's decision log in the save (N3.1, N3.5; head-coach-nuance game wiring). Each seat game's record
// (`gameRecord`: fourth-down decisions with model views, truth views and outcomes) is a chain segment of its own,
// appended here under the systemState key `career.decisionLog` so the review screens (N4, N5) and the legends
// export can read it after a reload. Append-only, like the log itself: a game already stored is never rewritten.
//
// Size (save target ~600 MB at season 30, MA-75): only games with at least one decision are stored, and a game
// holds its last-down calls, each a record plus model view, truth view and outcome. Measured (decision-record test,
// a full staff-run game): 33 entries, about 28 KB encoded. At 17 seat games a season that is about 0.5 MB a season
// and about 14 MB at season 30, about 2% of the target, before the save's compression.
import { decisions } from '@gm/models';
import type { loop } from '@gm/world';

/** systemState key of the career's decision log. */
export const DECISION_LOG_KEY = 'career.decisionLog';

/** One seat game's chain segment, as `decisions.DecisionLog.entries` wrote it. */
export interface StoredGameLog {
  readonly gameId: number;
  readonly seasonYear: number;
  readonly entries: readonly decisions.LogEntry[];
}

export interface DecisionLogStore {
  /** Games in the order they were played. */
  readonly games: readonly StoredGameLog[];
}

const EMPTY: DecisionLogStore = { games: [] };

export function decisionLogOf(world: loop.LiveWorld): DecisionLogStore {
  return (world.systemState.get(DECISION_LOG_KEY) as DecisionLogStore | undefined) ?? EMPTY;
}

/**
 * Appends a game's log. A log with no decision entry (only its segment header) is not kept; a game already stored
 * is left as it is. Returns whether the game was appended.
 */
export function appendGameLog(world: loop.LiveWorld, gameId: number, seasonYear: number, log: decisions.DecisionLog): boolean {
  const store = decisionLogOf(world);
  if (store.games.some((g) => g.gameId === gameId)) return false;
  if (!log.entries.some((e) => e.payload.kind === 'decision')) return false;
  world.systemState.set(DECISION_LOG_KEY, { games: [...store.games, { gameId, seasonYear, entries: [...log.entries] }] } satisfies DecisionLogStore);
  return true;
}

/** A stored game's log, re-verified and replayed (`DecisionLog.load` throws on a broken chain); null if absent. */
export function gameLogOf(world: loop.LiveWorld, gameId: number): decisions.DecisionLog | null {
  const g = decisionLogOf(world).games.find((x) => x.gameId === gameId);
  return g ? decisions.DecisionLog.load(g.entries) : null;
}
