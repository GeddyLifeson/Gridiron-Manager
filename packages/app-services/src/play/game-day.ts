// The user's game days kept from game to game (I10.6 game record; G-62 frame). When the seat's game is finished the
// frame's record (read-models/game-frame host `GameFrame.record()`) is appended under the world's systemState key
// `career.gameday`, so it rides in the live world's save: the command log (a replay over the same game gives the
// same record, Q1.3.1), the choices made (pregame talk, halftime items and new calls, postgame steps) and the
// team-level effects they carry into the week. Append-only: a game already stored is never rewritten.
//
// Who reads it: the season log's game page (I10.6.1 "the game's page shows the talk given, game balls, ... and the
// day-after choice"), and the week's room state through `gameDayCarry` (morale z and credibility since the season
// began, the last day-after's recovery and corrections efficiency, breakable acts). The locker room (PR 436 chain)
// takes `gameDayCarry` once it lands; until then nothing else moves from it.
//
// Player-level effects (game balls, media trust with a named player) stay in the record only: seat games still field
// placeholder rosters whose slot ids are not world people (career-flow-integrity 2026-11-29), so they reach no person.
//
// Size: a stored game is about 2 to 4 KB of JSON (log of 10 to 30 commands plus the postgame record); 17 games a
// season is under 70 KB, about 2 MB at season 30 before compression (MA-75 target ~600 MB).
import type { loop } from '@gm/world';
import type { FrameRecord } from '../read-models/game-frame/host.ts';

/** systemState key of the user's game days. */
export const GAMEDAY_KEY = 'career.gameday';

export interface StoredGameDay extends FrameRecord {
  readonly seasonYear: number;
  /** World week the game was played in. */
  readonly week: number;
}

export interface GameDayStore {
  /** Games in the order they were played. */
  readonly games: readonly StoredGameDay[];
}

const EMPTY: GameDayStore = { games: [] };

export function gameDaysOf(world: loop.LiveWorld): GameDayStore {
  return (world.systemState.get(GAMEDAY_KEY) as GameDayStore | undefined) ?? EMPTY;
}

/** Appends a finished game day; one already stored (same game id) is left out. Returns whether it was kept. */
export function appendGameDay(world: loop.LiveWorld, rec: FrameRecord, at: { readonly seasonYear: number; readonly week: number }): boolean {
  const store = gameDaysOf(world);
  if (store.games.some((g) => g.gameId === rec.gameId)) return false;
  const row: StoredGameDay = JSON.parse(JSON.stringify({ ...rec, seasonYear: at.seasonYear, week: at.week })) as StoredGameDay;
  world.systemState.set(GAMEDAY_KEY, { games: [...store.games, row] } satisfies GameDayStore);
  return true;
}

export function gameDayOf(world: loop.LiveWorld, gameId: string): StoredGameDay | null {
  return gameDaysOf(world).games.find((g) => g.gameId === gameId) ?? null;
}

/** What the season's game days carry into the coming week (the locker room's input). */
export interface GameDayCarry {
  readonly games: number;
  /** Sum of the postgame talks' and day-afters' morale z this season (each already bounded by its own cap). */
  readonly moraleZ: number;
  /** Sum of the credibility changes this season (L2). */
  readonly credibility: number;
  /** The last game's day after: recovery days and corrections efficiency for the week (I10.6.1). */
  readonly recoveryDays: number;
  readonly correctionsEfficiency: number;
  /** Breakable acts this season (skipped news conferences: media policy, I10.4.1). */
  readonly acts: number;
  /** Media mood this season: the sum of the media_mood signs of every answered conference (L6). */
  readonly mediaMood: number;
}

export function gameDayCarry(world: loop.LiveWorld, seasonYear: number): GameDayCarry {
  const games = gameDaysOf(world).games.filter((g) => g.seasonYear === seasonYear);
  const last = games[games.length - 1];
  let moraleZ = 0, credibility = 0, acts = 0, mediaMood = 0;
  for (const g of games) {
    moraleZ += g.effects.moraleZ;
    credibility += g.effects.credibilityDelta;
    acts += g.effects.acts.length;
    for (const m of g.effects.media) if (m.kind === 'media_mood') mediaMood += m.sign;
  }
  return { games: games.length, moraleZ, credibility, recoveryDays: last?.effects.recoveryDays ?? 0, correctionsEfficiency: last?.effects.correctionsEfficiency ?? 1, acts, mediaMood };
}
