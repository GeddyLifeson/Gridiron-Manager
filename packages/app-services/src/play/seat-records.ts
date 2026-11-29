// The user's game-day seat records kept from game to game (G-79; S5.5.1 role log). Each live seat game's graded
// records (`LiveSeat.roleRecords`) are appended under the world's systemState key `career.seat.records` when the game
// is finished, so they ride in the live world's save and a season line (S5.5.1: after `log.seasonMinGames` games in
// the role) and a career report can be read after a reload. Append-only, like the decision log: a game already
// stored is never rewritten. Simulated games' records stay marked and never count in certified mode (N4).
//
// Size (save target ~600 MB at season 30, MA-75): a record is about 250 bytes of JSON; a booth seat writes about two a
// snap he watches, about 65 to 130 a game. At 17 seat games a season that is at most about 0.55 MB a season and about
// 17 MB at season 30 before the save's compression. Measured in the seat-records test (one record's encoded size).
import { seats } from '@gm/career';
import type { loop } from '@gm/world';
import { buildRoleReportView, type RoleReportView } from '../read-models/seats/index.ts';

/** systemState key of the user's seat records. */
export const SEAT_RECORDS_KEY = 'career.seat.records';

/** One live seat game: the role he held and its graded records. */
export interface StoredSeatGame {
  readonly gameId: number;
  readonly seasonYear: number;
  readonly role: seats.SeatRole;
  readonly records: readonly seats.RoleRecord[];
}

export interface SeatRecordStore {
  /** Games in the order they were played. */
  readonly games: readonly StoredSeatGame[];
}

const EMPTY: SeatRecordStore = { games: [] };

export function seatRecordsOf(world: loop.LiveWorld): SeatRecordStore {
  return (world.systemState.get(SEAT_RECORDS_KEY) as SeatRecordStore | undefined) ?? EMPTY;
}

/** Appends a finished seat game. A game with no graded record, or one already stored, is left out. Returns whether it was kept. */
export function appendSeatGame(world: loop.LiveWorld, g: StoredSeatGame): boolean {
  const store = seatRecordsOf(world);
  if (!g.records.length || store.games.some((x) => x.gameId === g.gameId)) return false;
  world.systemState.set(SEAT_RECORDS_KEY, { games: [...store.games, { ...g, records: [...g.records] }] } satisfies SeatRecordStore);
  return true;
}

/** Every stored record of a season (or of the whole career with `seasonYear` null), plus a game still open. */
export function seatRecordsFor(world: loop.LiveWorld, seasonYear: number | null, open: readonly seats.RoleRecord[] = []): seats.RoleRecord[] {
  const games = seatRecordsOf(world).games.filter((g) => seasonYear === null || g.seasonYear === seasonYear);
  const stored = new Set(games.map((g) => g.gameId));
  return [...games.flatMap((g) => g.records), ...open.filter((r) => !stored.has(r.gameId))];
}

/**
 * The season line in a role (S5.5.1): measures over the season's games in that role, or null under
 * `log.seasonMinGames` games. `certifiedOnly` leaves out simulated games' estimated records (N4).
 */
export function seatSeasonLine(world: loop.LiveWorld, seasonYear: number, role: seats.SeatRole, open: readonly seats.RoleRecord[] = [], certifiedOnly = false): RoleReportView | null {
  const mine = seatRecordsFor(world, seasonYear, open).filter((r) => r.role === role);
  if (!seats.seasonLine(mine, role)) return null;
  return buildRoleReportView(seats.roleReport(mine, certifiedOnly), []);
}

/** The career report in a role over every stored game (certified mode reads `certifiedOnly`). */
export function seatCareerReport(world: loop.LiveWorld, role: seats.SeatRole, certifiedOnly = false): RoleReportView | null {
  const mine = seatRecordsFor(world, null).filter((r) => r.role === role);
  return mine.length ? buildRoleReportView(seats.roleReport(mine, certifiedOnly), []) : null;
}
