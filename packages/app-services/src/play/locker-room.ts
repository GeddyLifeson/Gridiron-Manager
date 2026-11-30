// The locker room in a live career (career wiring audit item 8; bible I1.6.1, I10.2.1, L2.5, L9.1).
// Until now the team talks, the losing-the-room state and the crisis engine ran only in tests. Here they run
// on the user's own team every week of a career, from the career year's weekly pass:
//
// - Team talks: the user queues a pregame theme and a postgame tone for the next seat game. After the game
//   the talks are scored by the gameday core (fit to what the players saw, times the coach's credibility),
//   the team's morale shift is kept for the week (it decays to zero by the next game, I10.2.1), and a
//   poor-fit talk costs credibility. A talk not queued is not given: the pregame falls to a coordinator or
//   captain (neutral, I1.6.1) and no postgame effect is applied. Nothing is scored for the user.
// - Losing the room (L2.5.2): each week the room's trust in the head coach (from the relationship records
//   the players keep about him, L1.1.1) and the team's culture are stepped through the locker-room core.
//   The flag is never shown on a screen (trouble.ts); it widens the crisis open limit (L9.1.1).
// - Crises (L9.1, L9.2.1, L9.2.8): the two outside classes (off-field incident, family emergency) are drawn
//   for the team's generated adults each week, proposed to the engine, and the engine's week runs: stage
//   clocks advance, at most one crisis opens a week, and every opened stage or close is a history event.
//   The engine's orders are kept for their owning systems (orders.ts): this file applies none itself.
//
// Every number used here is a value of the core modules (their PARAMS with status, the crisis catalogue
// with fact rows). This file adds no number of its own. State lives in the world's system state under
// `career.lockerRoom`, so it is saved with the world and folded into the world hash.
import { stream } from '@gm/engine-core';
import { crisis, gameday, lockerRoom as locker, players } from '@gm/career';
import { world as worldContent } from '@gm/football-content';
import type { WorldDate, WorldTier } from '@gm/schema';
import { league as leagueRules } from '@gm/rules-data';
import type { loop } from '@gm/world';
import { RELATIONSHIPS_KEY, relationshipStore, type RelationshipStore } from '../relationships/index.ts';
import { relationships as rel } from '@gm/people';
import { electCaptains, standings, rosterTies, type CaptainsRecord, type PlayerStanding } from './captains.ts';

type LiveWorld = loop.LiveWorld;

export const LOCKER_ROOM_KEY = 'career.lockerRoom';
/** systemState key of the user's game days (play/game-day.ts keeps them; the talks read the game as the players saw it). */
export const GAMEDAY_KEY = 'career.gameday';
const STREAM_CRISIS = 'career.crisis';

/** The crisis catalogue (G-32 content rows with fact ids). */
export const CRISIS_CATALOGUE = worldContent.CRISIS_CONTENT.catalogue as unknown as crisis.CrisisCatalogue;

export interface QueuedTalks {
  readonly pregame: gameday.PregameTheme | null;
  readonly postgame: gameday.PostgameTone | null;
  /** Up to two points for the postgame talk, from the game's list (I10.2.1). */
  readonly points: readonly string[];
}

/** One seat game's talks as given and scored. */
export interface TalkRecord {
  readonly gameId: number;
  readonly date: WorldDate;
  readonly pregame: gameday.PregameTheme | 'none';
  readonly pregameFocusZ: number;
  /** I8.2.2: the halftime talk's theme and its focus z, when one was given on the console. */
  readonly halftime?: { readonly theme: gameday.PregameTheme; readonly focusZ: number };
  readonly postgame: gameday.PostgameTone | 'none';
  readonly situation: gameday.Situation;
  readonly fit: gameday.FitBand | null;
  readonly moraleZ: number;
  readonly credibility: number;
}

export interface LockerRoomState {
  readonly v: 1;
  /** L3.3.1 consistency (hidden truth), stepped each week. Absent in saves from before it was kept: the start value. */
  consistency?: locker.ConsistencyState;
  /** L3.1.1 the team rule list the head coach published; null until he publishes one (strictness 0). */
  rules?: locker.TeamRuleList | null;
  queued: QueuedTalks;
  lastTheme: gameday.PregameTheme | null;
  themeStreak: number;
  lastTone: gameday.PostgameTone | null;
  toneStreak: number;
  /** Sum of the L2 credibility changes from poor-fit talks (ratio, I10.2.1). */
  credibilityShift: number;
  /** The last postgame morale shift and the day it was given (decays by the next game, I10.2.1). */
  morale: { z: number; day: number } | null;
  /** I10.5.2: the last day-after choice's morale gain (Victory Monday) and the game day; gone by the next game. */
  dayAfter?: { z: number; day: number } | null;
  talks: TalkRecord[];
  room: locker.RoomLostState;
  /** Week indices (league year) on which the room flag set or cleared, for the record. */
  roomEvents: { week: number; event: 'set' | 'cleared' }[];
  crisis: crisis.CrisisState;
  /** I8.2.2: the halftime talk given in the seat game now on the console, recorded with that game's talks. */
  halftime?: { theme: gameday.PregameTheme; focusZ: number } | null;
  lastHalftime?: gameday.PregameTheme | null;
  halftimeStreak?: number;
  /** Orders the crisis engine handed to their owning systems, kept until those systems take them. */
  orders: crisis.Order[];
  /** L2.2.1 this season's captains (captains.ts); absent before the first election. */
  captains?: CaptainsRecord | null;
  /** L2.1.1 the roster's ties as built at the election, sparse [x, y, tie] (TieGraph entries). */
  ties?: [number, number, number][];
  /** L2.5.1 players-only meetings held, and the seat game count at which the streak that set off the last one began. */
  meetings?: { week: number; season: number; streak: number; meaning: 'positive' | 'neutral' | 'warning' }[];
  meetingStreakStart?: number | null;
  /** Sum of the culture changes from players-only meetings, added to the club culture the room reads. */
  cultureShift?: number;
}

const NO_TALKS: QueuedTalks = { pregame: null, postgame: null, points: [] };

function freshState(): LockerRoomState {
  return {
    v: 1, queued: NO_TALKS, lastTheme: null, themeStreak: 0, lastTone: null, toneStreak: 0, credibilityShift: 0, morale: null,
    talks: [], room: locker.ROOM_OK, roomEvents: [], crisis: crisis.emptyCrisisState(), orders: [],
  };
}

export function lockerRoomState(world: LiveWorld): LockerRoomState {
  let s = world.systemState.get(LOCKER_ROOM_KEY) as LockerRoomState | undefined;
  if (!s) { s = freshState(); world.systemState.set(LOCKER_ROOM_KEY, s); }
  return s;
}

/** Queue the talks for the next seat game. Fields left out keep what was queued. */
export function queueTalks(world: LiveWorld, q: Partial<QueuedTalks>): QueuedTalks {
  const s = lockerRoomState(world);
  if (q.pregame !== undefined && q.pregame !== null && !gameday.PREGAME_THEMES.includes(q.pregame)) throw new Error(`locker room: no pregame theme ${q.pregame}`);
  if (q.postgame !== undefined && q.postgame !== null && !gameday.allowedTones(false, false).includes(q.postgame)) throw new Error(`locker room: no postgame tone ${q.postgame}`);
  s.queued = { ...s.queued, ...q, points: (q.points ?? s.queued.points).slice(0, 2) };
  return s.queued;
}

// ------------------------------------------------------------------------------------------- the room

const ageOn = (birth: WorldDate, now: WorldDate): number => now.seasonYear - birth.seasonYear - (birth.dayIndex > now.dayIndex ? 1 : 0);

/** The roster's players' records about the coach: the kept record, or the L1.1.1 starting record for a pairing with none yet. */
function rosterRecords(world: LiveWorld, teamId: number, coachId: number): players.RelationshipRecord[] {
  const store = relationshipStore(world).records;
  return (world.rosters.get(teamId) ?? []).map((id) => store[`${id}:${coachId}`]
    ?? players.newRecord({ holderId: id, aboutId: coachId, coachPlayerRegard: NEUTRAL_REGARD, season: world.date.seasonYear }));
}

/**
 * The coach's regard with players for a record that does not exist yet (E5, 0 to 1). The same neutral value
 * the game witnesses use (commands/game-calling/decision-record.ts) until E5 regard is wired.
 */
const NEUTRAL_REGARD = 0.5;

/** L2 credibility, 0 to 1: the room's mean buy-in toward the head coach (I10.2.1 "credibility runs 0 to 1 from L2"), plus poor-fit shifts. */
export function credibility(world: LiveWorld, teamId: number, coachId: number): number {
  const recs = rosterRecords(world, teamId, coachId);
  const mean = recs.length === 0 ? 0 : recs.reduce((a, r) => a + players.buyIn(r), 0) / recs.length;
  const v = mean / 100 + lockerRoomState(world).credibilityShift;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** The room's trust in the head coach, 0 to 100 (L2.5.2 input), weighted by L2.1.3 influence when it is given. */
function roomTrust(world: LiveWorld, teamId: number, coachId: number, influence?: ReadonlyMap<number, number>): number {
  const recs = rosterRecords(world, teamId, coachId);
  if (recs.length === 0) return 0;
  let w = 0; let t = 0;
  for (const r of recs) { const x = influence ? (influence.get(r.holderId) ?? 0) : 1; w += x; t += x * r.trust; }
  return w > 0 ? t / w : recs.reduce((a, r) => a + r.trust, 0) / recs.length;
}

/** Each rostered player's trust in the head coach (the kept record, or the L1.1.1 start). */
function trustMap(world: LiveWorld, teamId: number, coachId: number): Map<number, number> {
  return new Map(rosterRecords(world, teamId, coachId).map((r) => [r.holderId, r.trust]));
}

/** The kept tie graph, or the roster's initial ties before the first election. */
function tiesOf(world: LiveWorld, teamId: number): rel.TieGraph {
  const s = lockerRoomState(world);
  if (!s.ties) return rosterTies(world, teamId);
  const g = new rel.TieGraph();
  for (const [x, y, v] of s.ties) g.set(x, y, v);
  return g;
}

/** This week's standings of the user's roster (L2.1.3), with this season's captains. */
export function rosterStandings(world: LiveWorld, teamId: number): PlayerStanding[] {
  const c = lockerRoomState(world).captains;
  return standings(world, teamId, tiesOf(world, teamId), c && c.season === world.date.seasonYear ? c.ids : []);
}

/** Share of the room under 25 (I1.6.1 young share; the first-two-seasons half waits on a seasons-played field). */
function youngShare(world: LiveWorld, teamId: number): number {
  const ids = world.rosters.get(teamId) ?? [];
  if (ids.length === 0) return 0;
  let young = 0;
  for (const id of ids) { const p = world.people.get(id); if (p && ageOn(p.birthDate, world.date) < YOUNG_AGE) young++; }
  return young / ids.length;
}
/** I1.6.1: "share of the room under 25". */
const YOUNG_AGE = 25;

/** Seat team results of this season, in the order played. */
function seatResults(world: LiveWorld, teamId: number): loop.GameResult[] {
  return world.results.filter((r) => r.seasonYear === world.date.seasonYear && (r.homeTeamId === teamId || r.awayTeamId === teamId));
}

const won = (r: loop.GameResult, teamId: number): boolean => (r.homeTeamId === teamId ? r.homePoints > r.awayPoints : r.awayPoints > r.homePoints);

/** Win share before a game; expectation is the comparison of the two teams' records going in (no point spread is kept). */
function recordBefore(world: LiveWorld, teamId: number, gameId: number): number | null {
  let w = 0; let n = 0;
  for (const r of world.results) {
    if (r.gameId === gameId) break;
    if (r.seasonYear !== world.date.seasonYear || (r.homeTeamId !== teamId && r.awayTeamId !== teamId)) continue;
    n++; if (won(r, teamId)) w++;
  }
  return n === 0 ? null : w / n;
}

/** I10.2.1 expectation going in: the two teams' win shares this season before the game (no point spread is kept). */
export function expectationOf(world: LiveWorld, teamId: number, oppId: number, gameId: number): gameday.GameSummary['expectation'] {
  const a = recordBefore(world, teamId, gameId); const b = recordBefore(world, oppId, gameId);
  return a === null || b === null || a === b ? 'even' : a > b ? 'favoured' : 'underdog';
}

/**
 * The stakes of a seat game for the I1.6.1 talks (C3): an elimination (postseason) game or a game against a rival is
 * high. Rivals are the team's `rivalTeamIds` in the live world: the seeded pairs (U4 content and division pairs,
 * C1.2.3) and those formed by play (X7.1.1 rule 3, world people/rivals.ts).
 */
export function seatGameStakes(world: LiveWorld, teamId: number, opponentId: number | null | undefined, postseason: boolean): 'normal' | 'high' {
  if (postseason) return 'high';
  return opponentId != null && world.teams?.find((t) => t.id === teamId)?.rivalTeamIds.includes(opponentId) ? 'high' : 'normal';
}

/** The room's inputs to a seat game's talks, as `giveTalks` and `roomGameMods` read them (the frame shows the same). */
export interface RoomTalkInputs {
  readonly expectation: gameday.GameSummary['expectation'];
  readonly youngShare: number;
  readonly credibility: number;
  readonly lastTheme: gameday.PregameTheme | null;
  readonly themeStreak: number;
  readonly lastTone: gameday.PostgameTone | null;
  readonly toneStreak: number;
}

export function roomTalkInputs(world: LiveWorld, teamId: number, coachId: number, oppId: number, gameId: number): RoomTalkInputs {
  const s = lockerRoomState(world);
  return {
    expectation: expectationOf(world, teamId, oppId, gameId), youngShare: youngShare(world, teamId), credibility: credibility(world, teamId, coachId),
    lastTheme: s.lastTheme, themeStreak: s.themeStreak, lastTone: s.lastTone, toneStreak: s.toneStreak,
  };
}

export type CaptainChange =
  | { readonly method: 'appoint'; readonly ids: readonly number[] }
  | { readonly method: 'vote_with_veto'; readonly out: number; readonly in: number };

/**
 * The head coach overrides the vote once a season (L2.2.1): appoint his own list or veto one voted captain. The
 * bible's costs go on the players' records about him at once: each appointee the vote would not have chosen
 * costs trust team-wide and more for the player passed over; a veto costs trust team-wide.
 */
export function changeCaptains(world: LiveWorld, teamId: number, change: CaptainChange): CaptainsRecord {
  const s = lockerRoomState(world);
  const coachId = world.userPersonId;
  const c = s.captains;
  if (coachId === null || !c || c.season !== world.date.seasonYear) throw new Error('locker room: no captains elected this season');
  if (c.changed) throw new Error('locker room: the captains were already changed this season');
  const roster = new Set(world.rosters.get(teamId) ?? []);
  const named = change.method === 'appoint' ? change.ids : [change.in];
  for (const id of named) if (!roster.has(id)) throw new Error(`locker room: ${id} is not on the roster`);
  if (change.method === 'vote_with_veto' && !c.ids.includes(change.out)) throw new Error(`locker room: ${change.out} is not a captain`);
  const trust = trustMap(world, teamId, coachId);
  const st = rosterStandings(world, teamId);
  const cands = st.map((p) => ({ id: p.id, unit: p.unit, influence: p.influence, trustInCoach: trust.get(p.id) ?? 0 }));
  const r = change.method === 'appoint'
    ? locker.settleCaptains('appoint', c.ids, cands, change.ids)
    : locker.settleCaptains('vote_with_veto', c.ids, cands, [], { out: change.out, in: change.in });
  const store = relationshipStore(world);
  const records: Record<string, players.RelationshipRecord> = { ...store.records };
  for (const id of [...roster].sort((a, b) => a - b)) {
    const d = r.teamTrust + (r.passedOver.get(id) ?? 0);
    if (d === 0) continue;
    const k = `${id}:${coachId}`;
    const rec = records[k] ?? players.newRecord({ holderId: id, aboutId: coachId, coachPlayerRegard: NEUTRAL_REGARD, season: world.date.seasonYear });
    records[k] = { ...rec, trust: Math.max(0, Math.min(TRUST_MAX, rec.trust + d)) };
  }
  world.systemState.set(RELATIONSHIPS_KEY, { records } satisfies RelationshipStore);
  s.captains = { ...c, method: change.method, ids: r.captains, changed: true };
  return s.captains;
}
/** Relationship channels run 0 to 100 (L1.1.1). */
const TRUST_MAX = 100;

/** What the captains screen may read: the captains and the vote count. Influence and trust stay hidden (K9). */
export interface CaptainsView {
  readonly season: number | null;
  readonly method: locker.CaptainMethod | null;
  readonly captains: readonly { readonly id: number; readonly unit: locker.Unit; readonly votes: number }[];
  readonly mayChange: boolean;
  readonly meetings: readonly { readonly week: number; readonly season: number; readonly streak: number }[];
}

export function captainsView(world: LiveWorld, teamId: number): CaptainsView {
  const s = lockerRoomState(world);
  const c = s.captains && s.captains.season === world.date.seasonYear ? s.captains : null;
  const votes = new Map(c?.votes ?? []);
  const unit = new Map(c ? rosterStandings(world, teamId).map((p) => [p.id, p.unit]) : []);
  return {
    season: c?.season ?? null, method: c?.method ?? null,
    captains: (c?.ids ?? []).map((id) => ({ id, unit: unit.get(id) ?? 'offense', votes: votes.get(id) ?? 0 })),
    mayChange: c !== null && !c.changed,
    // The meaning is the room's reading of the coach (hidden truth); the screen shows only that one was held.
    meetings: (s.meetings ?? []).map((m) => ({ week: m.week, season: m.season, streak: m.streak })),
  };
}

// ------------------------------------------------------------------------------------------- talks

/**
 * After each seat game: the queued talks are given and scored, and the queue clears. The game summary is what
 * the players saw (I10.2.1): result, margin and the expectation going in. Penalty, turnover and effort notes
 * are not in the world's result row yet, so `sloppy` and `lowEffort` stay false and no point is supported.
 */
export function giveTalks(world: LiveWorld, teamId: number, coachId: number, gameId: number): TalkRecord | null {
  const s = lockerRoomState(world);
  const r = world.results.find((x) => x.gameId === gameId);
  if (!r) return null;
  const mine = r.homeTeamId === teamId ? r.homePoints : r.awayPoints;
  const theirs = r.homeTeamId === teamId ? r.awayPoints : r.homePoints;
  const oppId = r.homeTeamId === teamId ? r.awayTeamId : r.homeTeamId;
  const expectation = expectationOf(world, teamId, oppId, gameId);
  const q = s.queued;

  const theme = q.pregame ?? 'none';
  const themeStreak = theme !== 'none' && theme === s.lastTheme ? s.themeStreak : 0;
  const pre = gameday.pregameTalk({ theme, stakes: seatGameStakes(world, teamId, oppId, r.kind === 'postseason'), youngShare: youngShare(world, teamId), sameThemeStreak: themeStreak, keys: [] });
  if (theme !== 'none') { s.themeStreak = theme === s.lastTheme ? s.themeStreak + 1 : 1; s.lastTheme = theme; }

  // The game as the players saw it: the game-day frame's box (sloppy, the points it supports) when the user's frame
  // kept this game, otherwise result and margin only.
  const seen = seenOnFrame(world, gameId);
  const game: gameday.GameSummary = { won: mine > theirs, margin: Math.abs(mine - theirs), expectation, sloppy: seen?.sloppy ?? false, lowEffort: seen?.lowEffort ?? false, supports: seen?.supports ?? [] };
  const cred = credibility(world, teamId, coachId);
  let rec: TalkRecord;
  if (q.postgame) {
    const toneStreak = q.postgame === s.lastTone ? s.toneStreak : 0;
    const post = gameday.postgameTalk({ tone: q.postgame, points: q.points, game, credibility: cred, sameToneStreak: toneStreak, callouts: [] });
    s.toneStreak = q.postgame === s.lastTone ? s.toneStreak + 1 : 1;
    s.lastTone = q.postgame;
    s.credibilityShift += post.credibilityDelta;
    s.morale = { z: post.moraleZ, day: world.date.dayIndex };
    rec = { gameId, date: world.date, pregame: theme, pregameFocusZ: pre.focusZ, postgame: q.postgame, situation: post.situation, fit: post.fit, moraleZ: post.moraleZ, credibility: cred };
  } else {
    s.morale = null;
    rec = { gameId, date: world.date, pregame: theme, pregameFocusZ: pre.focusZ, postgame: 'none', situation: gameday.situationOf(game), fit: null, moraleZ: 0, credibility: cred };
  }
  if (s.halftime) { rec = { ...rec, halftime: { theme: s.halftime.theme, focusZ: s.halftime.focusZ } }; s.halftime = null; }
  s.talks.push(rec);
  s.queued = NO_TALKS;
  return rec;
}

/** The N2 summary the game-day frame kept for a seat game (play/game-day.ts), or null when the frame did not keep it. */
function seenOnFrame(world: LiveWorld, gameId: number): gameday.GameSummary | null {
  const store = world.systemState.get(GAMEDAY_KEY) as { games?: readonly { gameId: string; summary?: gameday.GameSummary }[] } | undefined;
  return store?.games?.find((g) => g.gameId === String(gameId))?.summary ?? null;
}

/**
 * I10.5.2: the day-after choice reaches the room. A Victory Monday's morale gain is kept from the game day and fades
 * to zero by the next game; a day off after a loss or a sloppy win costs credibility with the room, added to the
 * same shift the poor-fit talks move (L2). A normal or shortened day carries neither. Call once per game.
 */
export function dayAfterToRoom(world: LiveWorld, effect: gameday.DayAfterEffect): void {
  const s = lockerRoomState(world);
  s.dayAfter = effect.moraleZ !== 0 ? { z: effect.moraleZ, day: world.date.dayIndex } : null;
  s.credibilityShift += effect.credibilityDelta;
}

/** The day-after morale gain still held today (I10.5.2: zero by the next game). */
export function dayAfterMoraleNow(world: LiveWorld): number {
  const d = lockerRoomState(world).dayAfter;
  return d ? gameday.dayAfterMoraleAt(d.z, world.date.dayIndex - d.day) : 0;
}

/** The team's morale shift today from the game just played: the postgame talk and the day after (I10.2.1, I10.5.2). */
export function teamMoraleNow(world: LiveWorld): number {
  return talkMoraleNow(world) + dayAfterMoraleNow(world);
}

/** The team morale shift from the last postgame talk today (I10.2.1 decay: half by mid-week, gone by the next game). */
export function talkMoraleNow(world: LiveWorld): number {
  const m = lockerRoomState(world).morale;
  return m ? gameday.postgameMoraleAt(m.z, world.date.dayIndex - m.day) : 0;
}

// ------------------------------------------------------------------------------------------- the seat's game

/** The league's club discipline model (league rule `club_discipline.model`, L3.1 and L3.5.1). */
export type DisciplineModel = locker.TeamRuleList['model'];

/** The model of a level's 2026 league rules (`club_discipline.model`). */
export function disciplineModelOf(level: 'pro' | 'college'): DisciplineModel {
  return leagueRules.resolveLeagueRules(level === 'pro' ? 'pro_league_2026' : 'college_league_2026').opt('club_discipline.model') as DisciplineModel;
}

/** What the seat team brings to its game from the room (season-session `SeatGameMods`). */
export interface RoomGameMods {
  /** L3.4.1, in the engine's names (schema SimTeam `teamDiscipline`). */
  readonly teamDiscipline: { readonly offPresnap: number; readonly defPresnap: number; readonly defCoverage: number; readonly postPlay: number };
  /** I1.6.1: the queued pregame talk's focus, falling to 0 by the end of the first quarter. Empty without a talk. */
  readonly talkFocus: readonly { readonly z: number; readonly fromGameMin: number; readonly untilGameMin: number }[];
}

/**
 * L3.4.1 inputs on the user's team: culture strength (the world culture's tradition strength, 0 to 100, the value the
 * room-lost step reads), the kept consistency and the published rule list's strictness, and the room flag.
 */
export function teamDisciplineNow(world: LiveWorld, teamId: number, model: DisciplineModel): locker.TeamDiscipline {
  const s = lockerRoomState(world);
  return locker.teamDiscipline({
    culture: world.cultures.get(teamId)?.traditionStrength ?? 0,
    consistency: (s.consistency ?? locker.newConsistency()).value,
    strictness: s.rules ? locker.strictness(s.rules) : 0,
    roomLost: s.room.flag,
  }, { model });
}

/**
 * The room's part of the next seat game (L3.4.1, I1.6.1): the team discipline multipliers and the queued pregame
 * talk's opening focus. The same talk is scored again after the game by `giveTalks` with the same inputs, so the
 * record and what the game played agree.
 */
export function roomGameMods(world: LiveWorld, teamId: number, model: DisciplineModel, postseason: boolean, opponentId?: number | null): RoomGameMods {
  const s = lockerRoomState(world);
  const d = teamDisciplineNow(world, teamId, model);
  const theme = s.queued.pregame ?? 'none';
  const talkFocus: RoomGameMods['talkFocus'][number][] = [];
  if (theme !== 'none') {
    const pre = gameday.pregameTalk({
      theme, stakes: seatGameStakes(world, teamId, opponentId, postseason), youngShare: youngShare(world, teamId),
      sameThemeStreak: theme === s.lastTheme ? s.themeStreak : 0, keys: [],
    });
    if (pre.focusZ !== 0) talkFocus.push({ z: pre.focusZ, fromGameMin: 0, untilGameMin: gameday.pregameDecayGameMin() });
  }
  return { teamDiscipline: { offPresnap: d.off_presnap, defPresnap: d.def_presnap, defCoverage: d.def_coverage, postPlay: d.post_play }, talkFocus };
}

/**
 * I1.6.1: a pregame talk given on the game-day frame, scored as the queued one is (`roomGameMods`): the room's young
 * share and the theme streak. The theme is queued too, so the talk scored after the game is the same one.
 */
export function pregameTalkFocus(world: LiveWorld, teamId: number, theme: gameday.PregameTheme, postseason: boolean, opponentId?: number | null): { readonly z: number; readonly untilGameMin: number } {
  if (!gameday.PREGAME_THEMES.includes(theme)) throw new Error(`locker room: no pregame theme ${theme}`);
  const s = lockerRoomState(world);
  const pre = gameday.pregameTalk({ theme, stakes: seatGameStakes(world, teamId, opponentId, postseason), youngShare: youngShare(world, teamId), sameThemeStreak: theme === s.lastTheme ? s.themeStreak : 0, keys: [] });
  queueTalks(world, { pregame: theme });
  return { z: pre.focusZ, untilGameMin: gameday.pregameDecayGameMin() };
}

/**
 * I8.2.2: the halftime talk, by the I1.6.1 rules (fit to the stakes and the room, shrunk by repeating the same halftime
 * theme game after game). Its focus starts at the second half's kickoff and is gone by the end of the third quarter
 * (the I1.6.1 decay, one quarter). Returns the talk to put on the console session.
 */
export function halftimeTalk(world: LiveWorld, teamId: number, theme: gameday.PregameTheme, postseason: boolean, periodLengthS: number, opponentId?: number | null): { readonly z: number; readonly untilGameMin: number } {
  if (!gameday.PREGAME_THEMES.includes(theme)) throw new Error(`locker room: no halftime theme ${theme}`);
  const s = lockerRoomState(world);
  const streak = theme === s.lastHalftime ? (s.halftimeStreak ?? 0) : 0;
  const pre = gameday.pregameTalk({ theme, stakes: seatGameStakes(world, teamId, opponentId, postseason), youngShare: youngShare(world, teamId), sameThemeStreak: streak, keys: [] });
  s.halftimeStreak = streak + 1;
  s.lastHalftime = theme;
  s.halftime = { theme, focusZ: pre.focusZ };
  return { z: pre.focusZ, untilGameMin: 2 * periodLengthS / 60 + gameday.pregameDecayGameMin() };
}

// ------------------------------------------------------------------------------------------- weekly

export interface LockerWeek {
  readonly room: 'set' | 'cleared' | null;
  readonly crisesOpened: readonly number[];
  readonly crisesClosed: readonly number[];
  readonly triggersDrawn: number;
}

function crisisContext(world: LiveWorld, teamId: number, level: string): crisis.CrisisContext {
  const s = lockerRoomState(world);
  const tier = (world.tiers.get(teamId) ?? 1) as WorldTier;
  return {
    catalogue: CRISIS_CATALOGUE,
    levelOf: () => level,
    person: (id) => guardPerson(world, id),
    eventExists: (id) => world.log.get(id) !== undefined,
    // The two outside classes have no cause in an owning system: a queued one expires after the queue window (L9.1.1).
    causeHolds: (t) => t.causeEventIds.length > 0 && t.causeEventIds.every((id) => world.log.get(id) !== undefined),
    roomLost: () => s.room.flag,
    coachOf: () => world.userPersonId,
    stream: (scope) => stream(world.seed, STREAM_CRISIS, scope),
    sink: {
      append(d) {
        // A world made without the crisis types (older test worlds) or a team below the type's tier keeps the
        // crisis in the engine's state only: nothing is written and a later event carries no cause (MA-66).
        const def = world.logOptions.registry.get(d.type);
        if (!def || d.tier > def.minTier) return 0;
        // A stage clock that ran out earlier in the week is logged on the day the week runner sees it: the log
        // keeps simulation order (X2.1.1 rule 4); the crisis's own timeline keeps the clock's date.
        const late = d.when.date.seasonYear < world.date.seasonYear || (d.when.date.seasonYear === world.date.seasonYear && d.when.date.dayIndex < world.date.dayIndex);
        const r = world.log.emit({
          type: d.type, date: late ? world.date : d.when.date, period: d.when.period, clockTenths: d.when.clockTenths, competitionId: d.competitionId,
          teamId: d.where.teamId, venueId: d.where.venueId, actors: d.actors, subjects: d.subjects, payload: d.payload,
          witnesses: d.witnesses, causeId: d.causeId === 0 ? null : d.causeId, tier: d.tier, source: 'sim',
        });
        if (!r.ok) throw new Error(`locker room: crisis event ${d.type} refused (${r.code}): ${r.reason}`);
        return r.event.id;
      },
    },
    tier,
    source: 'sim',
  };
}

function guardPerson(world: LiveWorld, id: number): crisis.HazardPerson | null {
  const p = world.people.get(id);
  if (!p) return null;
  return {
    personId: id, origin: p.origin, minor: ageOn(p.birthDate, world.date) < ADULT_AGE, hasFamily: p.life?.householdId != null,
    // X5 stress and the D5 off-field risk are not kept on world people yet: league mean risk and no stress.
    stress: 0, offFieldRisk: 1,
  };
}
/** L9.1.2 rule 3: minors never get personal events. Age of majority 18. */
const ADULT_AGE = 18;

/** The team's people the outside draws read: the roster and the staff, never the user (his life is E8's). */
function teamPeople(world: LiveWorld, teamId: number): crisis.HazardPerson[] {
  const ids = new Set<number>(world.rosters.get(teamId) ?? []);
  for (const j of world.jobs.values()) if (j.teamId === teamId && j.holderPersonId !== null) ids.add(j.holderPersonId);
  if (world.userPersonId !== null) ids.delete(world.userPersonId);
  return [...ids].sort((a, b) => a - b).map((id) => guardPerson(world, id)).filter((p): p is crisis.HazardPerson => p !== null);
}

/** One week of the user's locker room: the room-lost step, then the crisis draws and the engine's week. */
export function lockerRoomWeek(world: LiveWorld, teamId: number, level: string): LockerWeek {
  const s = lockerRoomState(world);
  const coachId = world.userPersonId;
  let room: 'set' | 'cleared' | null = null;
  if (coachId !== null) {
    const results = seatResults(world, teamId);
    let streak = 0;
    for (let i = results.length - 1; i >= 0 && !won(results[i]!, teamId); i--) streak++;
    const trust = trustMap(world, teamId, coachId);
    if ((world.rosters.get(teamId) ?? []).length > 0 && s.captains?.season !== world.date.seasonYear) {
      const ties = rosterTies(world, teamId);
      s.ties = ties.entries();
      s.captains = electCaptains(world, teamId, (id) => trust.get(id) ?? 0);
    }
    const st = rosterStandings(world, teamId);
    const influence = new Map(st.map((p) => [p.id, p.influence]));
    // L2.5.1: the meeting is held once per losing streak, the week the streak reaches the threshold or later.
    const streakStart = results.length - streak;
    const capts = (s.captains?.ids ?? []).filter((id) => influence.has(id)).map((id) => ({ influence: influence.get(id)!, trustInCoach: trust.get(id) ?? 0 }));
    const fresh = streak > 0 && s.meetingStreakStart !== streakStart;
    const meeting = fresh ? locker.playersOnlyMeeting({ losingStreak: streak, captains: capts }) : null;
    if (meeting?.kind === 'players_only_meeting') {
      s.meetingStreakStart = streakStart;
      (s.meetings ??= []).push({ week: world.week, season: world.date.seasonYear, streak, meaning: meeting.meaning });
      s.cultureShift = (s.cultureShift ?? 0) + meeting.cultureDelta;
    }
    const culture = (world.cultures.get(teamId)?.traditionStrength ?? 0) + (s.cultureShift ?? 0);
    const step = locker.stepRoomLost(s.room, { week: world.week, weightedTrust: roomTrust(world, teamId, coachId, influence), culture, visibleSign: meeting?.kind === 'players_only_meeting' && meeting.meaning === 'warning' });
    s.room = step.state as locker.RoomLostState;
    room = step.event;
    if (room) s.roomEvents.push({ week: world.week, event: room });
  }
  // L3.3.1: no case is decided in a career yet (the discipline desk is not wired), so each week is a quiet week.
  s.consistency = locker.consistencyWeek(s.consistency ?? locker.newConsistency(), false, false);
  const ctx = crisisContext(world, teamId, level);
  const triggers = crisis.drawOutsideTriggers(CRISIS_CATALOGUE, teamId, teamPeople(world, teamId), world.date, ctx.stream);
  crisis.proposeTriggers(s.crisis, triggers, ctx);
  const r = crisis.crisisWeek(s.crisis, teamId, world.date, ctx);
  s.orders.push(...r.orders);
  applyOrders(world, teamId);
  return { room, crisesOpened: r.opened, crisesClosed: r.closedIds, triggersDrawn: triggers.length };
}

// ------------------------------------------------------------------------------------------- the user's crisis acts

/** The crisis act set (G-32 acts.json). */
export const CRISIS_ACTS = worldContent.CRISIS_CONTENT.acts as unknown as crisis.ActsFile;

/**
 * The powers the user's head coach holds for crisis acts (L5.2.1, S3): team discipline always (L3, the head coach's
 * rules), roster and staff when the club's final say for that domain is his job (TeamRecord `finalSay`).
 */
export function userPowers(world: LiveWorld, teamId: number): Set<string> {
  const out = new Set<string>(['discipline']);
  const me = world.userPersonId;
  if (me === null) return out;
  const job = [...world.jobs.values()].find((j) => j.teamId === teamId && j.holderPersonId === me);
  const fs = world.teams.find((t) => t.id === teamId)?.finalSay;
  if (job && fs) {
    if (fs.roster === job.id) out.add('roster');
    if (fs.staffHiring === job.id) out.add('staff');
  }
  return out;
}

/** The acts each open crisis on the user's team offers him now (L9.3.1): do, or ask the person who holds the power. */
export function crisisOptions(world: LiveWorld, teamId: number, level: string): { readonly crisisId: number; readonly typeId: string; readonly acts: readonly crisis.OfferedAct[] }[] {
  const s = lockerRoomState(world);
  const ctx = crisisContext(world, teamId, level);
  const powers = userPowers(world, teamId);
  return crisis.openFor(s.crisis, teamId).map((c) => ({ crisisId: c.id, typeId: c.typeId, acts: crisis.offeredActs(c, ctx, CRISIS_ACTS, powers) }));
}

/**
 * The user takes one act on an open crisis (L9.3.1). The engine returns the orders for the owning systems; the
 * relationship orders are applied at once (`applyOrders`), the rest wait for their owners.
 */
export function takeCrisisAct(world: LiveWorld, teamId: number, level: string, crisisId: number, input: crisis.ActInput): { readonly orders: number; readonly applied: number } {
  const s = lockerRoomState(world);
  const orders = crisis.takeAct(s.crisis, crisisId, input, world.date, crisisContext(world, teamId, level), CRISIS_ACTS, userPowers(world, teamId));
  s.orders.push(...orders);
  return { orders: orders.length, applied: applyOrders(world, teamId) };
}

/**
 * The relationship memory each crisis memory class writes (L1.1.2 rows of events.json): the crisis engine names its
 * own classes; each is the L1 event the bible describes for the same thing (told first, found out, caught lying).
 */
const MEMORY_KIND: Readonly<Record<string, string>> = {
  told_before_found_out: 'told_before_depth_chart',
  found_out_elsewhere: 'found_out_depth_chart',
  lied_to_found_out: 'lied_found_out',
};

/**
 * Applies the kept orders whose owner is the relationship store (L1.1.1): a `memory` order on its holder's record
 * about the coach, a `group_memory` order on every team member's (roster for `team`, the team's staff for `staff`).
 * Orders for owners not kept in a career yet (hours, fan and booster mood, upstairs and knowers memories, owner
 * events) stay in the queue. Returns how many records changed.
 */
export function applyOrders(world: LiveWorld, teamId: number): number {
  const s = lockerRoomState(world);
  const store = relationshipStore(world);
  const records: Record<string, players.RelationshipRecord> = { ...store.records };
  let changed = 0;
  const write = (holderId: number, aboutId: number, memoryClass: string, amount: number | null, eventId: number | null): void => {
    const kind = MEMORY_KIND[memoryClass] ?? memoryClass;
    try { players.eventKind(kind); } catch { return; }
    const k = `${holderId}:${aboutId}`;
    const r = records[k] ?? players.newRecord({ holderId, aboutId, coachPlayerRegard: NEUTRAL_REGARD, season: world.date.seasonYear });
    records[k] = players.applyEvent(r, { kind, date: world.date, ...(amount === null ? {} : { strength: amount }), eventId }, {}).record;
    changed++;
  };
  const rest: crisis.Order[] = [];
  for (const o of s.orders) {
    if (o.kind === 'memory' && MEMORY_KIND[o.memoryClass] !== undefined) write(o.holderId, o.aboutId, o.memoryClass, o.amount, o.sourceEventId);
    else if (o.kind === 'group_memory' && (o.group === 'team' || o.group === 'staff') && MEMORY_KIND[o.memoryClass] !== undefined) {
      const ids = o.group === 'team' ? (world.rosters.get(o.teamId) ?? [])
        : [...world.jobs.values()].filter((j) => j.teamId === o.teamId && j.holderPersonId !== null).map((j) => j.holderPersonId!);
      for (const id of [...ids].sort((a, b) => a - b)) if (id !== o.aboutId) write(id, o.aboutId, o.memoryClass, o.amount, o.sourceEventId);
    } else rest.push(o);
  }
  s.orders = rest;
  if (changed) world.systemState.set(RELATIONSHIPS_KEY, { records } satisfies RelationshipStore);
  return changed;
}

/** What the career screens may read: the talks given, open crises, and the morale shift today. Never the room flag (trouble.ts). */
export interface LockerRoomView {
  readonly queued: QueuedTalks;
  readonly talks: readonly TalkRecord[];
  readonly openCrises: readonly { readonly id: number; readonly typeId: string; readonly stageId: string; readonly subjectIds: readonly number[]; readonly public: boolean }[];
  readonly history: readonly crisis.CrisisHistoryEntry[];
  readonly pendingOrders: number;
  /** Team morale shift today in z from the last game's talk and day after (I10.2.1, I10.5.2). */
  readonly moraleZ: number;
}

export function lockerRoomView(world: LiveWorld, teamId: number): LockerRoomView {
  const s = lockerRoomState(world);
  return {
    queued: s.queued, talks: s.talks,
    openCrises: crisis.openFor(s.crisis, teamId).map((c) => ({ id: c.id, typeId: c.typeId, stageId: c.stageId, subjectIds: c.subjectIds, public: c.public })),
    history: s.crisis.history, pendingOrders: s.orders.length, moraleZ: teamMoraleNow(world),
  };
}
