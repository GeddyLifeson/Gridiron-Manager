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
// Player-level effects reach the real people (`applyGameDayPeople`): seat games field the clubs' world people since
// PR 429, so a box player id is a world person id. Each lands as a memory on that person's relationship record of
// the head coach (career.relationships, L1.1.1), the store the room's credibility, buy-in and trust already read.
// The frame's talks are queued into the locker room (`frameTalksToRoom`) so its scorer (real credibility from the
// room) gives them after the game; the frame's own talk numbers stay in the record for the game's page.
//
// Size: a stored game is about 2 to 4 KB of JSON (log of 10 to 30 commands plus the postgame record); 17 games a
// season is under 70 KB, about 2 MB at season 30 before compression (MA-75 target ~600 MB).
import { gameday, players } from '@gm/career';
import type { loop } from '@gm/world';
import type { FrameRecord, FrameTalkContext } from '../read-models/game-frame/host.ts';
import { RELATIONSHIPS_KEY, relationshipStore, type RelationshipStore } from '../relationships/index.ts';
import { GAMEDAY_KEY, queueTalks, roomTalkInputs, type QueuedTalks } from './locker-room.ts';

/** systemState key of the user's game days. */
export { GAMEDAY_KEY };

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

// ------------------------------------------------------------------------------------------- people

/**
 * D12 satisfaction is not held on a world person (world portal params `stand.satisfaction`), so a game ball's I10.2.2
 * gain (satisfaction units, 0 to 1 scale) lands as an L1.2.4 `praise` memory on the receiver's record of the coach,
 * on the record's 0 to 100 scale. H4.2.2 rule 3: public praise is "a small morale gain". The x100 scale change is
 * this file's: Assumption (unit conversion, no source).
 */
const SATISFACTION_TO_RECORD = 100;
/** The coach's regard for a record that does not exist yet: the neutral value the room and witnesses use. */
const NEUTRAL_REGARD = 0.5;

export interface GameDayPeopleContext {
  /** The head coach the records are about (the user at the head chair). */
  readonly coachId: number;
  /** The user's team: receivers must be on its roster or staff. */
  readonly teamId: number;
}

export interface GameDayPeopleResult {
  /** Memories written, one per receiver, named media answer and callout. */
  readonly applied: number;
  /** Rows naming nobody on the team (a unit, an id not on the roster or staff), recorded only. */
  readonly skipped: number;
}

/**
 * The game day's person effects (I10.2.1 callouts, I10.2.2 game balls, I10.4.1 named answers). Each one is a memory
 * on the named person's record of the coach, dated today:
 * - game ball to a player, assistant or staff member: `praise` at the ball's gain (the repeat factor already in it);
 * - postgame talk callout and a media `player_trust -1` (criticise_player, injury said beyond disclosure):
 *   `public_callout` (H4.2.2, L1.1.2); with `room_memory` the room is listed as witnesses (L1.1.2 rule 4);
 * - media `player_trust +1` naming him (protect, praise, accountable): `praise` at the low-profile ball's size.
 * Rows naming nobody on the team are skipped. Idempotent per game: a game already applied is left out.
 */
export function applyGameDayPeople(world: loop.LiveWorld, rec: FrameRecord, ctx: GameDayPeopleContext): GameDayPeopleResult {
  const done = appliedGames(world);
  if (done.includes(rec.gameId)) return { applied: 0, skipped: 0 };
  const roster = new Set(world.rosters.get(ctx.teamId) ?? []);
  const staff = new Set([...world.jobs.values()].filter((j) => j.teamId === ctx.teamId && j.holderPersonId !== null).map((j) => j.holderPersonId!));
  const records: Record<string, players.RelationshipRecord> = { ...relationshipStore(world).records };
  const room = [...roster].sort((a, b) => a - b);
  let applied = 0, skipped = 0;
  const personOf = (id: string | null, kinds: 'player' | 'any'): number | null => {
    if (id === null || !/^\d+$/.test(id)) return null;
    const n = Number(id);
    if (n === ctx.coachId || !world.people.has(n)) return null;
    return roster.has(n) || (kinds === 'any' && staff.has(n)) ? n : null;
  };
  const write = (holderId: number, kind: string, strength: number | undefined, witnesses: readonly number[]): void => {
    const k = `${holderId}:${ctx.coachId}`;
    const r = records[k] ?? players.newRecord({ holderId, aboutId: ctx.coachId, coachPlayerRegard: NEUTRAL_REGARD, season: world.date.seasonYear });
    const facets = world.people.get(holderId)?.traitBlock.facets ?? {};
    records[k] = players.applyEvent(r, { kind, date: world.date, ...(strength === undefined ? {} : { strength }), witnesses: witnesses.filter((w) => w !== holderId) }, facets).record;
    applied++;
  };

  for (const b of rec.effects.recognitions) {
    const id = b.kind === 'unit' ? null : personOf(b.receiver, b.kind === 'player' ? 'player' : 'any');
    if (id === null || b.gain === 0) { skipped++; continue; }
    write(id, 'praise', b.gain * SATISFACTION_TO_RECORD, []);
  }
  for (const c of rec.postgame.talk?.effect.callouts ?? []) {
    const id = personOf(c.playerId, 'player');
    if (id === null) { skipped++; continue; }
    write(id, 'public_callout', undefined, []);
  }
  const remembered = new Set(rec.effects.media.filter((m): m is Extract<gameday.MediaEffect, { kind: 'room_memory' }> => m.kind === 'room_memory').map((m) => m.playerId));
  for (const m of rec.effects.media) {
    if (m.kind !== 'player_trust') continue;
    const id = personOf(m.playerId, 'player');
    if (id === null) { if (m.playerId !== null) skipped++; continue; }
    if (m.sign < 0) write(id, 'public_callout', undefined, remembered.has(m.playerId) ? room : []);
    else write(id, 'praise', BALL_LOW_PROFILE * SATISFACTION_TO_RECORD, []);
  }
  if (applied > 0) world.systemState.set(RELATIONSHIPS_KEY, { records } satisfies RelationshipStore);
  world.systemState.set(PEOPLE_APPLIED_KEY, [...done, rec.gameId]);
  return { applied, skipped };
}

/** I10.2.2 `ball.lowProfileGain` (gameday params): the size a named public praise in the news conference takes. */
const BALL_LOW_PROFILE = gameday.PARAMS.params.find((p) => p.name === 'ball.lowProfileGain')!.value;

/** systemState key: game ids whose person effects were applied (so a reload and a second keep apply nothing twice). */
export const PEOPLE_APPLIED_KEY = 'career.gameday.people';

function appliedGames(world: loop.LiveWorld): readonly string[] {
  return (world.systemState.get(PEOPLE_APPLIED_KEY) as readonly string[] | undefined) ?? [];
}

/**
 * The frame's talks become the locker room's queued talks for this game (I1.6.1 pregame theme, I10.2.1 postgame tone
 * and points), so the room's scorer gives them after the game with the room's real credibility (locker-room
 * `giveTalks`). A talk the frame did not give leaves the queue as the career screens set it. Returns the queue.
 */
export function frameTalksToRoom(world: loop.LiveWorld, rec: FrameRecord): QueuedTalks {
  let pregame: gameday.PregameTheme | null = null;
  for (const c of rec.log) if (c.type === 'pregame.do_task' && (gameday.PREGAME_THEMES as readonly string[]).includes(c.theme ?? '')) pregame = c.theme as gameday.PregameTheme;
  const t = rec.postgame.talk;
  const tone = t && (gameday.allowedTones(false, false) as readonly string[]).includes(t.tone) ? t.tone as gameday.PostgameTone : null;
  return queueTalks(world, { ...(pregame ? { pregame } : {}), ...(tone && t ? { postgame: tone, points: t.points.slice(0, 2) } : {}) });
}

// ------------------------------------------------------------------------------------------- the frame's inputs

/** I10.5.2 rule 4: the window a Victory Monday keeps counting against the next one. */
const OFF_REPEAT_WEEKS = gameday.PARAMS.params.find((p) => p.name === 'dayafter.offRepeatWeeks')!.value;

/** Victory Mondays granted in the four weeks before `week` this season (I10.5.2 rule 4). */
export function offsInLastFourWeeks(world: loop.LiveWorld, seasonYear: number, week: number): number {
  return gameDaysOf(world).games.filter((g) => g.seasonYear === seasonYear && g.week < week && g.week >= week - OFF_REPEAT_WEEKS && g.postgame.dayAfter === 'off').length;
}

/**
 * The real inputs of a seat game's frame (G-62): the room's talk inputs (expectation from the two records going in,
 * the young share, the head coach's credibility, theme and tone repeats) and the Victory Mondays already granted, so
 * the talks and the day after on the screens score as the locker room scores them after the game.
 */
export function frameContextOf(world: loop.LiveWorld, o: { readonly teamId: number; readonly coachId: number; readonly opponentId: number; readonly gameId: number }): FrameTalkContext {
  return { ...roomTalkInputs(world, o.teamId, o.coachId, o.opponentId, o.gameId), offsInLastFourWeeks: offsInLastFourWeeks(world, world.date.seasonYear, world.week) };
}
