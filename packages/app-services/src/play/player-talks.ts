// One-on-one talks and promises on the user's team in a live career (career wiring audit item 8, part 6; bible
// L1.2, L1.3, L1.5.2). The conversation and promise cores (career players conversations.ts, promises.ts,
// honesty.ts) ran only in tests. Here:
//
// - Talks (L1.2.1): the user holds a conversation of a type his rung offers (L1.5.2 table) with one of "his
//   players" (head coach: everyone; coordinator: his side; position coach: his room). The core scores it from
//   the player's record about the user, his facets and the approach; the memory goes on that record through
//   the shared event ledger (players.applyEvent), and a talk the user holds himself adds familiarity.
// - Promises (L1.3.1): a promise can ride on a role or playing-time talk. Only promise types whose test the
//   career can run from its own facts are taken: `start` (first team at the opening snap), judged at the next
//   weekly pass from the player's role that week (captains.ts standings: the 11 personnel and nickel lineups by
//   skill rank: the career's weekly role reading until the depth chart joins careers). A promise to an injured player is void
//   with no penalty (L1.3.1 rule 4); one to a player who left the roster closes as "left" (no rule names an
//   outcome for that, so no memory is written). Kept or broken writes the core's memory
//   and moves coach_word (L1.3.2), which scales every later statement.
// - Demotions (L1.2.3): a role drop between two weekly passes raises exactly one prompt; the user answers it
//   (tell him now, the position coach, say nothing) and the core's memory is written.
//
// Every number is a core PARAM (with status) or a bible rule; this file adds none. State lives in the world's
// system state under `career.playerTalks`, so it is saved with the world and folded into the world hash.
// Usage promises (part 8): snap share, touches and targets per game over N games, and a position (lines up there on
// at least half his scrimmage snaps, promise.positionShare) over N games, judged on the career's participation
// record (participation.ts; definitions sourced there) once his team has played the N games after the promise.
// The rest of the L1.3.1 starting set (part 9; definitions and sources in research/promise-remaining-definitions-2026-11-29.md):
// - compete: first-team reps (first unit, depth index 0, outside walkthrough periods) in at least
//   promise.competePractices practices, counted over the practice blocks of the first practice week after the promise,
//   or its first promise.competePractices blocks when that week holds fewer (a staff week resolves one block). The
//   window is an Assumption (L1.3.1 names none). Judged once the window's practices have run.
// - speak_to_gm (pro): the user raises him in the weekly roster meeting (L5.2.3, roster-meeting.ts) by the next
//   meeting, a week on (L5.2.3: the meeting is weekly).
// - redshirt / no_redshirt (college, seasons model only): his regular-season appearances this season against the
//   redshirt line (rule key eligibility.redshirt_max_games, Verified; postseason games do not count). Refused for a
//   player the age model alone governs (no redshirt line, T5.2.1) or one past the line already.
// - hear_first: his next role drop (the demotion prompt, L1.2.3) must be answered "tell him now" by the user himself;
//   answered through the position coach or not at all, or still unanswered at the next weekly pass (the depth chart
//   posted), it is broken.
// Injury voids only the promises about playing (start, usage, compete, redshirt types): it does not stop the user
// speaking to the general manager or telling a player first (L1.3.1 rule 4 reads "when injury makes it impossible").
// Not wired yet (stated, not guessed): the half-strength broken-promise memory for witnesses with ties, delegated talks
// (no position coach lookup by room).
import { stream } from '@gm/engine-core';
import { players } from '@gm/career';
import type { WorldDate } from '@gm/schema';
import { health, type loop } from '@gm/world';
import { RELATIONSHIPS_KEY, relationshipStore, type RelationshipStore } from '../relationships/index.ts';
import type { MeetingInputs, MeetingSubject } from '../read-models/meeting/model.ts';
import type { PlayerStanding } from './captains.ts';
import { playerGamesSince, positionShare, regularAppearances } from './participation.ts';
import type { PracticeRecord } from './practice-desk.ts';
import { raisedSince } from './roster-meeting.ts';

type LiveWorld = loop.LiveWorld;

export const PLAYER_TALKS_KEY = 'career.playerTalks';
const STREAM_TALKS = 'career.talks';
/** Promise types the career can judge from its own facts (see the header). */
export const CAREER_PROMISE_TYPES: readonly players.PromiseType[] = ['start', 'snap_share', 'touches', 'targets', 'position', 'compete', 'speak_to_gm', 'redshirt', 'no_redshirt', 'hear_first'];
/** Promise types only one level judges: the roster meeting is a pro meeting (L5.2.3); redshirts are college (T5.2.1). */
export const PROMISE_LEVEL: Readonly<Partial<Record<players.PromiseType, 'pro' | 'college'>>> = { speak_to_gm: 'pro', redshirt: 'college', no_redshirt: 'college' };
/** Promise types injury does not void: nothing about playing (see the header). */
const NOT_VOIDED_BY_INJURY: readonly players.PromiseType[] = ['speak_to_gm', 'hear_first'];
/** Days to the next weekly roster meeting (L5.2.3: weekly). */
const DAYS_TO_ROSTER_MEETING = 7;

/** What the career year hands the promise tests beyond the world: practice history, rules, the season's stage. */
export interface PromiseContext {
  readonly practices?: readonly PracticeRecord[];
  /** Rule lookup at the seat's level (numeric keys). */
  readonly rule?: (key: string) => number | undefined;
  /** The current season's regular season is over (redshirt promises settle). */
  readonly regularSeasonOver?: boolean;
}
/** Promise types measured over a number of the team's games (participation.ts). */
export const USAGE_PROMISE_TYPES: readonly players.PromiseType[] = ['snap_share', 'touches', 'targets', 'position'];
/** Scrimmage position slots a position promise may name (captains.ts slots without the specialists). */
export const PROMISE_POSITIONS: readonly string[] = ['QB', 'RB', 'WR', 'TE', 'T', 'G', 'C', 'DE', 'DT', 'LB', 'CB', 'S'];

export interface TalkLog {
  readonly seq: number;
  readonly date: WorldDate;
  readonly playerId: number;
  readonly typeId: string;
  readonly approach: players.Approach;
  readonly declined: boolean;
  readonly band: 'good' | 'neutral' | 'bad';
  readonly promiseId: number | null;
}

export interface PlayerTalksState {
  readonly v: 1;
  promises: players.LedgerPromise[];
  nextPromiseId: number;
  /** coach_word (L1.3.2) of the user; null until his first talk. */
  word: players.CoachWord | null;
  talks: TalkLog[];
  seq: number;
  /** Each rostered player's role at the last weekly pass, [id, role], for the demotion prompts (L1.2.3). */
  roles: [number, players.Role][];
  /** Demotion prompts waiting for the user's answer. */
  demotions: players.DemotionPrompt[];
}

function freshState(): PlayerTalksState {
  return { v: 1, promises: [], nextPromiseId: 1, word: null, talks: [], seq: 0, roles: [], demotions: [] };
}

export function playerTalksState(world: LiveWorld): PlayerTalksState {
  let s = world.systemState.get(PLAYER_TALKS_KEY) as PlayerTalksState | undefined;
  if (!s) { s = freshState(); world.systemState.set(PLAYER_TALKS_KEY, s); }
  return s;
}

/** The coach's regard with players for a record that does not exist yet: the neutral value locker-room.ts uses. */
const NEUTRAL_REGARD = 0.5;
/** E2.1.1 rung number to the L1.5.2 table's rung (rung 4 teaches half a room: the position coach row). */
const RUNG_OF_NUMBER: readonly string[] = ['student_assistant', 'student_assistant', 'graduate_assistant', 'quality_control', 'position_coach', 'position_coach', 'coordinator', 'coordinator', 'head_coach', 'head_coach'];

/** The user's seat on the team: his highest held job, or head coach when he holds none (the season session puts him in charge). */
export function userSeat(world: LiveWorld, teamId: number): { readonly rung: string; readonly side: string | null; readonly positionGroup: string | null } {
  let best: { rung: number; side: string; positionGroup: string } | null = null;
  for (const j of world.jobs.values()) {
    if (j.teamId !== teamId || j.holderPersonId === null || j.holderPersonId !== world.userPersonId) continue;
    if (!best || j.rung > best.rung) best = { rung: j.rung, side: j.side, positionGroup: j.positionGroup };
  }
  if (!best) return { rung: 'head_coach', side: null, positionGroup: null };
  return { rung: RUNG_OF_NUMBER[best.rung] ?? 'head_coach', side: best.side, positionGroup: best.positionGroup };
}

/** Pro players hold individual contracts (the CBA); college players do not under these rules (L1.4.4 switch). */
const playerContracts = (level: 'pro' | 'college'): boolean => level === 'pro';

/** The career's role steps (L1.2.2) from the weekly standing: reserves on the special-teams seat are core special-teamers. */
export function roleOf(p: PlayerStanding): players.Role {
  if (p.role === 'starter') return 'starter';
  if (p.role === 'rotation') return 'rotation';
  return p.unit === 'special_teams' ? 'special_teams_core' : 'situational';
}

function addDays(d: WorldDate, n: number): WorldDate { return { ...d, dayIndex: d.dayIndex + n }; }
const facetsOf = (world: LiveWorld, id: number): Readonly<Record<string, number>> => world.people.get(id)?.traitBlock.facets ?? {};

function recordOf(world: LiveWorld, holderId: number, coachId: number, store: Record<string, players.RelationshipRecord>): players.RelationshipRecord {
  return store[`${holderId}:${coachId}`] ?? players.newRecord({ holderId, aboutId: coachId, coachPlayerRegard: NEUTRAL_REGARD, season: world.date.seasonYear });
}

function wordOf(s: PlayerTalksState, coachId: number): players.CoachWord {
  if (!s.word || s.word.coachId !== coachId) s.word = players.newCoachWord(coachId, 0);
  return s.word;
}

export interface TalkRequest {
  readonly playerId: number;
  readonly typeId: string;
  readonly approach: Exclude<players.Approach, 'delegate'>;
  readonly reason?: 'none' | 'true' | 'false';
  /** A promise attached to the talk (L1.3.1); only `CAREER_PROMISE_TYPES`. */
  readonly promise?: { readonly type: players.PromiseType; readonly measure?: players.PromiseMeasure } | null;
}

/** Checks a promise's measure (L1.3.1): usage promises need whole games, a threshold or a position. Returns the measure kept. */
export function promiseMeasure(type: players.PromiseType, m: players.PromiseMeasure | undefined): players.PromiseMeasure {
  if (!USAGE_PROMISE_TYPES.includes(type)) return {};
  const games = m?.games;
  if (games === undefined || !Number.isInteger(games) || games < 1) throw new Error(`player talks: a ${type} promise needs a whole number of games, 1 or more`);
  if (type === 'position') {
    if (!m?.position || !PROMISE_POSITIONS.includes(m.position)) throw new Error(`player talks: a position promise needs one of ${PROMISE_POSITIONS.join(', ')}`);
    return { games, position: m.position };
  }
  const t = m?.threshold;
  if (t === undefined || !Number.isFinite(t) || t <= 0 || (type === 'snap_share' && t > 1)) throw new Error(`player talks: a ${type} promise needs a threshold above 0${type === 'snap_share' ? ' and at most 1' : ''}`);
  return { games, threshold: t };
}

export interface TalkOutcome {
  readonly held: boolean;
  readonly declined: boolean;
  readonly band: 'good' | 'neutral' | 'bad';
  readonly replyKey: string;
  readonly minutes: number;
  readonly promise: players.LedgerPromise | null;
}

/** Hold one conversation with a player (L1.2.1), optionally with a promise (L1.3.1). */
export function talkTo(world: LiveWorld, teamId: number, level: 'pro' | 'college', standings: readonly PlayerStanding[], req: TalkRequest, ctx: PromiseContext = {}): TalkOutcome {
  const coachId = world.userPersonId;
  if (coachId === null) throw new Error('player talks: no user in this world');
  const me = standings.find((p) => p.id === req.playerId);
  if (!me) throw new Error(`player talks: ${req.playerId} is not on the roster`);
  const seat = userSeat(world, teamId);
  if (!players.typesOffered(seat.rung, playerContracts(level)).includes(req.typeId)) throw new Error(`player talks: a ${seat.rung} does not hold a ${req.typeId} talk (L1.5.2)`);
  if (seat.rung === 'coordinator' && seat.side !== null && !sideHas(seat.side, me.unit)) throw new Error(`player talks: ${req.playerId} is not on the coordinator's side (L1.5.2)`);
  if (req.promise && !CAREER_PROMISE_TYPES.includes(req.promise.type)) throw new Error(`player talks: a ${req.promise.type} promise is not judged in careers yet`);
  if (req.promise) promiseAllowed(world, teamId, level, req.playerId, req.promise.type, ctx);
  const measure = req.promise ? promiseMeasure(req.promise.type, req.promise.measure) : {};
  const s = playerTalksState(world);
  const store = { ...relationshipStore(world).records };
  const rec = recordOf(world, req.playerId, coachId, store);
  const facets = facetsOf(world, req.playerId);
  const seq = s.seq++;
  const draw = stream(world.seed, STREAM_TALKS, [world.date.seasonYear, world.date.dayIndex, seq]);
  const youth = level === 'college' ? players.youthScale(me.seasonsWithTeam + 1, true) : 1;
  const r = players.holdConversation({
    typeId: req.typeId, approach: req.approach, date: world.date, playerRecord: rec, facets, reason: req.reason ?? 'none',
    beforeVisible: false, byPhone: health.isOut(world, req.playerId), statementMultiplier: players.statementMultiplier(wordOf(s, coachId)),
    withPromise: !!req.promise, youthScale: youth, draw: draw.uniform(),
  });
  let promise: players.LedgerPromise | null = null;
  if (r.held && r.memory) {
    let next = players.applyEvent(rec, { kind: r.memory.kind, date: world.date, strength: r.memory.strength, scale: r.memory.scale }, facets).record;
    if (r.userFamiliarity) next = players.talkFamiliarity(next, draw.uniform());
    store[`${req.playerId}:${coachId}`] = next;
    world.systemState.set(RELATIONSHIPS_KEY, { records: store } satisfies RelationshipStore);
    if (req.promise) {
      promise = {
        id: s.nextPromiseId++, fromPersonId: coachId, toPersonId: req.playerId, type: req.promise.type, measure,
        // A usage promise is due once its games are played (the facts run short until then); `start` at the next game.
        madeOn: world.date, due: dueOf(req.promise.type, world.date), status: 'open', room: me.slot, onBehalfOf: null,
        rung: seat.rung, beyondAuthority: !players.mayPromise(seat.rung), fromRecruiting: false, pathBack: false,
      };
      s.promises.push(promise);
    }
  }
  s.talks.push({ seq, date: world.date, playerId: req.playerId, typeId: req.typeId, approach: req.approach, declined: r.declined, band: r.band, promiseId: promise?.id ?? null });
  return { held: r.held, declined: r.declined, band: r.band, replyKey: r.replyKey, minutes: r.userMinutes, promise };
}
/** "Start" is tested at the next game: one week of the weekly calendar. */
const DAYS_TO_NEXT_GAME = 7;

/** When a promise's test may first run. Fact-driven types are due at once and wait for their facts. */
function dueOf(type: players.PromiseType, d: WorldDate): WorldDate {
  if (type === 'start') return addDays(d, DAYS_TO_NEXT_GAME);
  if (type === 'speak_to_gm') return addDays(d, DAYS_TO_ROSTER_MEETING);
  return d;
}

/** Refuses a promise the career cannot hold the user to for this player (level, redshirt line, model). */
export function promiseAllowed(world: LiveWorld, teamId: number, level: 'pro' | 'college', playerId: number, type: players.PromiseType, ctx: PromiseContext): void {
  const only = PROMISE_LEVEL[type];
  if (only && only !== level) throw new Error(`player talks: a ${type} promise is a ${only} promise`);
  // A role drop already waiting for his answer: the change is in, so "first" can no longer be promised (answer it first).
  if (type === 'hear_first' && playerTalksState(world).demotions.some((d) => d.playerId === playerId)) throw new Error(`player talks: a role change for ${playerId} is already waiting for your word`);
  if (type !== 'redshirt' && type !== 'no_redshirt') return;
  const max = ctx.rule?.('eligibility.redshirt_max_games');
  if (max === undefined) throw new Error('player talks: no redshirt line in this rule set (eligibility.redshirt_max_games)');
  const e = world.people.get(playerId)?.playing?.eligibility.college;
  const ageFrom = ctx.rule?.('eligibility.age_model_first_entry_year');
  if (ageFrom !== undefined && e?.clockStartYear != null && e.clockStartYear >= ageFrom) throw new Error(`player talks: ${playerId} is under the age model, which has no redshirt line (T5.2.1)`);
  if (type === 'redshirt' && e?.redshirtUsed) throw new Error(`player talks: ${playerId} has used his redshirt season`);
  if (regularAppearances(world, teamId, playerId, world.date.seasonYear) > max) throw new Error(`player talks: ${playerId} is past the redshirt line this season`);
}

/** Facts for compete, speak_to_gm and the redshirt types (see the header); empty when not yet known. */
function otherFacts(world: LiveWorld, teamId: number, p: players.LedgerPromise, ctx: PromiseContext): Partial<players.PromiseFacts> {
  switch (p.type) {
    case 'compete': {
      const id = String(p.toPersonId);
      const after = (ctx.practices ?? []).filter((r) => r.dayIndex !== undefined && r.firstTeam !== undefined
        && (r.seasonYear > p.madeOn.seasonYear || (r.seasonYear === p.madeOn.seasonYear && r.dayIndex >= p.madeOn.dayIndex)));
      const need = players.PARAMS.params.find((r) => r.name === 'promise.competePractices')!.value;
      if (after.length < need) return {};
      const first = after[0]!;
      const week = after.filter((r) => r.seasonYear === first.seasonYear && r.week === first.week);
      // The first practice week after the promise, or its first `need` practices when that week holds fewer
      // (a staff week resolves one representative block).
      const window = week.length >= need ? week : after.slice(0, need);
      return { firstTeamPracticeReps: window.filter((r) => (r.firstTeam?.[id] ?? 0) > 0).length };
    }
    case 'speak_to_gm': return { raisedInRosterMeeting: raisedSince(world, p.toPersonId, p.madeOn) };
    case 'redshirt': case 'no_redshirt': {
      const max = ctx.rule?.('eligibility.redshirt_max_games');
      if (max === undefined) return {};
      const n = regularAppearances(world, teamId, p.toPersonId, p.madeOn.seasonYear);
      if (n > max) return { redshirted: false };
      const over = world.date.seasonYear > p.madeOn.seasonYear || ctx.regularSeasonOver === true;
      return over ? { redshirted: true } : {};
    }
    default: return {};
  }
}

/** Writes a judged promise's memory and coach_word change (L1.3.1, L1.3.2) into the store. */
function writeOutcome(world: LiveWorld, s: PlayerTalksState, coachId: number, p: players.LedgerPromise, o: players.PromiseOutcome, store: Record<string, players.RelationshipRecord>): void {
  if (o.memoryKind === null) return;
  const rec = recordOf(world, p.toPersonId, coachId, store);
  store[`${p.toPersonId}:${coachId}`] = players.applyEvent(rec, { kind: o.memoryKind, date: world.date }, facetsOf(world, p.toPersonId)).record;
  if (o.outcome === 'kept' || o.outcome === 'broken') s.word = players.applyWordEvent(wordOf(s, coachId), { kind: o.outcome === 'kept' ? 'promise_kept' : 'promise_broken', sourceEventId: p.id });
}

function sideHas(side: string, unit: string): boolean {
  if (side === 'offense') return unit === 'offense';
  if (side === 'defense') return unit === 'defense';
  if (side === 'special_teams') return unit === 'special_teams';
  return true;
}

/**
 * The usage facts of a promise (L1.3.1 tests): the first `games` games of his team after it was made, from the
 * career's participation record. Fewer games played: no facts, so the promise stays pending. A position promise
 * over games in which he took no scrimmage snap was not kept (he did not line up there).
 */
function usageFacts(world: LiveWorld, teamId: number, p: players.LedgerPromise): Partial<players.PromiseFacts> {
  if (!USAGE_PROMISE_TYPES.includes(p.type)) return {};
  const n = p.measure.games ?? 1;
  const games = playerGamesSince(world, teamId, p.toPersonId, p.madeOn);
  if (games.length < n) return {};
  const window = games.slice(0, n);
  return {
    snapShares: window.map((g) => g.snapShare),
    touchesPerGame: window.map((g) => g.touches),
    targetsPerGame: window.map((g) => g.targets),
    positionSnapShare: positionShare(window, p.measure.position ?? '') ?? 0,
  };
}

export interface TalksWeek {
  readonly judged: readonly { readonly promiseId: number; readonly outcome: 'kept' | 'broken' | 'void' | 'left' }[];
  readonly newDemotions: number;
}

/**
 * The weekly pass (from the career year's world pass): judge open promises that are due against the week's
 * facts, write kept and broken memories and coach_word changes, and raise one demotion prompt per role drop.
 */
export function playerTalksWeek(world: LiveWorld, teamId: number, standings: readonly PlayerStanding[], ctx: PromiseContext = {}): TalksWeek {
  const s = playerTalksState(world);
  const coachId = world.userPersonId;
  const roleNow = new Map(standings.map((p) => [p.id, roleOf(p)] as const));
  const judged: { promiseId: number; outcome: 'kept' | 'broken' | 'void' | 'left' }[] = [];
  // Demotion prompts still unanswered from an earlier pass: the depth chart has posted without his hearing it first.
  const unanswered = new Set(s.demotions.map((d) => d.playerId));
  if (coachId !== null) {
    let store: Record<string, players.RelationshipRecord> | null = null;
    s.promises = s.promises.map((p) => {
      if (p.status !== 'open') return p;
      const role = roleNow.get(p.toPersonId);
      // He left the roster: L1.3.1 names no outcome for that, so the promise closes as "left" with no memory.
      if (role === undefined) { judged.push({ promiseId: p.id, outcome: 'left' }); return { ...p, status: 'left' as const }; }
      const injured = !NOT_VOIDED_BY_INJURY.includes(p.type) && health.isOut(world, p.toPersonId);
      const facts: players.PromiseFacts = {
        startedOpeningSnap: role === 'starter', injured, ...usageFacts(world, teamId, p), ...otherFacts(world, teamId, p, ctx),
        ...(p.type === 'hear_first' && unanswered.has(p.toPersonId) ? { roleChangePostedBeforeTalk: true } : {}),
      };
      const o = players.judgePromise(p, facts, world.date);
      if (o.outcome === 'pending') return p;
      judged.push({ promiseId: p.id, outcome: o.outcome });
      store ??= { ...relationshipStore(world).records };
      writeOutcome(world, s, coachId, p, o, store);
      return o.promise;
    });
    if (store) world.systemState.set(RELATIONSHIPS_KEY, { records: store } satisfies RelationshipStore);
  }
  const before = new Map(s.roles);
  const prompts = before.size === 0 ? [] : players.demotionPrompts(before, roleNow, false);
  const waiting = new Set(s.demotions.map((d) => d.playerId));
  const fresh = prompts.filter((d) => !waiting.has(d.playerId));
  s.demotions.push(...fresh);
  s.roles = [...roleNow.entries()].sort((a, b) => a[0] - b[0]);
  return { judged, newDemotions: fresh.length };
}

/** The user answers a demotion prompt (L1.2.3); the core's memory goes on the player's record about him. */
export function answerDemotion(world: LiveWorld, playerId: number, choice: players.DemotionChoice): void {
  const s = playerTalksState(world);
  const coachId = world.userPersonId;
  const i = s.demotions.findIndex((d) => d.playerId === playerId);
  if (i < 0 || coachId === null) throw new Error(`player talks: no demotion waiting for ${playerId}`);
  const prompt = s.demotions[i]!;
  const m = players.demotionMemory(prompt, choice);
  const store = { ...relationshipStore(world).records };
  const rec = recordOf(world, playerId, coachId, store);
  store[`${playerId}:${coachId}`] = players.applyEvent(rec, { kind: m.kind, date: world.date, ...(m.strength !== undefined ? { strength: m.strength } : {}) }, facetsOf(world, playerId)).record;
  // "You will hear it from me first" (L1.3.1): kept only when the user tells him himself before the chart posts.
  s.promises = s.promises.map((p) => {
    if (p.status !== 'open' || p.type !== 'hear_first' || p.toPersonId !== playerId) return p;
    const o = players.judgePromise(p, { roleChangePostedBeforeTalk: choice !== 'tell_now' }, world.date);
    writeOutcome(world, s, coachId, p, o, store);
    return o.promise;
  });
  world.systemState.set(RELATIONSHIPS_KEY, { records: store } satisfies RelationshipStore);
  s.demotions.splice(i, 1);
}

/** Inputs for the meeting screen (read-models meeting) about one player, or the tracker alone with no subject. */
export function meetingInputs(world: LiveWorld, teamId: number, level: 'pro' | 'college', standings: readonly PlayerStanding[], subjectId: number | null): MeetingInputs {
  const s = playerTalksState(world);
  const coachId = world.userPersonId ?? -1;
  const seat = userSeat(world, teamId);
  const nameOf = (id: number): string => { const n = world.people.get(id)?.name; return n ? `${n.first} ${n.last}` : String(id); };
  let subject: MeetingSubject | null = null;
  const st = subjectId === null ? undefined : standings.find((p) => p.id === subjectId);
  if (st) {
    const last = [...s.talks].reverse().find((t) => t.playerId === st.id && !t.declined);
    subject = {
      personId: st.id, name: nameOf(st.id), roleKey: `role.${roleOf(st)}`, depthChartRole: roleOf(st), mood: null,
      lastTalk: last ? { date: last.date, typeId: last.typeId, bandKey: `talk.band.${last.band}` } : null,
      imported: false, positionCoachId: null,
    };
  }
  return {
    userId: coachId, rung: seat.rung, playerContracts: playerContracts(level), today: world.date, subject,
    promises: s.promises.filter((p) => p.fromPersonId === coachId || p.onBehalfOf === coachId).map((p) => ({ ...p, toName: nameOf(p.toPersonId) })),
    wordEvents: (s.word?.history ?? []).map((h) => ({ kind: h.kind, sourceEventId: h.sourceEventId })),
  };
}
