// The user's job security (E4, K8.3.1 rule 2, K6.5.2): the same confidence, reviews and firing that every AI
// head coach and coordinator lives under, and what he sees of it. Confidence stays hidden truth (A3 ruling 21);
// what reaches him are the E4.4.1 signs as dated facts, never a "hot seat" label, and the record of his exits.
//
// coaches.ts runs the procedure for everyone (inSeason, mainReviews, unitReviews); this file keeps his side of
// it under one system-state key, so the app's career screens read it and the save carries it. Assistants hear
// their head coach's signs weakened by rung (E4.7.1).
//
// Assumptions (flagged, US-1 to US-3; the turnover README lists them):
//   US-1 media mood reads 50 (neutral): no off-screen media model runs yet (K8.7.1).
//   US-2 the general manager's view is absent (null): no off-screen GM view of the coach exists, so `leaks`
//        does not fire.
//   US-3 the penultimate contract year is never flagged here: his contract lives in the app's coach file
//        (career.coach), not the world, and off-screen contracts are TO-04.
import { stream } from '@gm/engine-core';
import { market } from '@gm/career';
import type { stakeholders } from '@gm/front-office';
import type { LiveWorld } from '../loop/types.ts';

/** `LiveWorld.systemState` key of the user's job-security record. */
export const USER_SECURITY_KEY = 'world.turnover.userSecurity';
const STREAM_SIGNS = 'world.turnover.userSecurity.signs';

/** US-1: media mood with no off-screen media model. */
export const NEUTRAL_MEDIA_MOOD = 50;

/** A sign he saw: about his own seat, or (as an assistant) his head coach's seat, heard second hand. */
export interface UserSign {
  readonly sign: market.Sign;
  readonly season: number;
  readonly week: number;
  readonly dayIndex: number;
  readonly teamId: number;
  /** Whose seat the sign is about. */
  readonly about: 'own' | 'head_coach';
}

/** A job he lost to a decision above him (E4.3, K7.6.1 rule 5). */
export interface UserExit {
  readonly kind: 'fired';
  readonly season: number;
  readonly week: number;
  readonly dayIndex: number;
  readonly teamId: number;
  readonly seatId: number;
  readonly rung: number;
  readonly midSeason: boolean;
  readonly role: 'head_coach' | 'coordinator' | 'assistant';
}
/**
 * A season he spent in a chair on a team, judged against the public expectation (E4.1.1, E5.1.2 rule 6): the sum of
 * the team's pregame win chances as the public saw them. For the reputation record's results events (E5.2).
 */
export interface UserSeason {
  readonly season: number;
  readonly teamId: number;
  readonly competitionId: number;
  /** His highest rung on the team at the season's end (E5.7.1: how far his name carries). */
  readonly rung: number;
  readonly headCoach: boolean;
  /** The side of that chair (E5.2.2 "unit" results): absent on records written before it was kept. */
  readonly side?: 'offense' | 'defense' | 'special_teams' | 'head_coach' | 'front_office';
  readonly games: number;
  readonly wins: number;
  readonly expectedWins: number;
  readonly postseasonWins: number;
  readonly title: boolean;
}
/** His boss's season evaluation of him as an assistant (S4.3.2) and what it decided (S4.5.1). */
export interface UserReview {
  readonly season: number;
  readonly teamId: number;
  readonly seatId: number;
  readonly rung: number;
  readonly bossPersonId: number;
  /** Duty family to rating 0 to 100. */
  readonly areas: Readonly<Record<string, number>>;
  readonly overall: number;
  readonly decision: 'promoted' | 'kept_with_raise' | 'kept' | 'role_reduced' | 'not_renewed' | 'come_with_me' | 'left_behind';
}

export interface UserSecurityState {
  readonly signs: readonly UserSign[];
  readonly exits: readonly UserExit[];
  /** His bosses' season evaluations (S4.3.2), oldest first. Absent in older records. */
  readonly reviews?: readonly UserReview[];
  /** Seasons he finished in a chair, oldest first. Absent in older records. */
  readonly seasons?: readonly UserSeason[];
  /** E4.4.1 cooldown memory per seat watched, keyed `teamId:headPersonId`. */
  readonly memory: Readonly<Record<string, market.SignMemory>>;
}

const EMPTY: UserSecurityState = { signs: [], exits: [], memory: {} };

export function userSecurityOf(world: LiveWorld): UserSecurityState {
  return (world.systemState.get(USER_SECURITY_KEY) as UserSecurityState | undefined) ?? EMPTY;
}

function write(world: LiveWorld, s: UserSecurityState): void {
  world.systemState.set(USER_SECURITY_KEY, s);
}

/** Week number for the sign cooldown: seasons apart are always past it. */
const weekNo = (world: LiveWorld): number => world.date.seasonYear * 100 + world.week;

/** What the decider and the review say about one head coach's seat this week. */
export interface SeatRead {
  readonly confidence: number;
  readonly decider: stakeholders.DecisionMakerProfile;
  readonly mainReview: boolean;
  readonly keptWithConditions: boolean;
}

/** E4.4.1 seat state from the decider's profile (involvement is his mean appetite to interfere). */
export function seatStateOf(r: SeatRead): market.SeatState {
  const vals = Object.values(r.decider.interference);
  const involvement = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
  return {
    confidence: r.confidence, mediaMood: NEUTRAL_MEDIA_MOOD, gmView: null, ownerInvolvement: involvement, ownerCandour: r.decider.candour,
    enteringPenultimateYear: false, mainReview: r.mainReview, keptWithConditions: r.keptWithConditions,
  };
}

/**
 * One week of signs about the head coach of `teamId`, written to his record when the user is that head coach
 * (`userRung` null) or an assistant on that staff (`userRung` his rung, E4.7.1). The draws come from a stream
 * keyed by team, head coach, season and week, so AI teams' streams are untouched and a replay gives the same signs.
 */
export function noteSigns(world: LiveWorld, teamId: number, headPersonId: number, r: SeatRead, userRung: number | null): readonly market.Sign[] {
  const s = userSecurityOf(world);
  const key = `${teamId}:${headPersonId}`;
  const rng = stream(world.seed, STREAM_SIGNS, [teamId, headPersonId, world.date.seasonYear, world.week, r.mainReview ? 1 : 0]);
  const roll = market.rollSigns(seatStateOf(r), weekNo(world), s.memory[key] ?? {}, rng);
  const heard = userRung === null ? roll.fired : market.assistantView(roll.fired, userRung, rng);
  const about: UserSign['about'] = userRung === null ? 'own' : 'head_coach';
  const added = heard.map((sign) => ({ sign, season: world.date.seasonYear, week: world.week, dayIndex: world.date.dayIndex, teamId, about }));
  write(world, { ...s, memory: { ...s.memory, [key]: roll.memory }, signs: [...s.signs, ...added] });
  return heard;
}

/** Writes a firing of the user into his record. */
export function noteExit(world: LiveWorld, exit: Omit<UserExit, 'kind' | 'season' | 'week' | 'dayIndex'>): void {
  const s = userSecurityOf(world);
  write(world, { ...s, exits: [...s.exits, { kind: 'fired', season: world.date.seasonYear, week: world.week, dayIndex: world.date.dayIndex, ...exit }] });
}

/** Writes his boss's evaluation of the season `r.season` into his record. */
export function noteReview(world: LiveWorld, r: UserReview): void {
  const s = userSecurityOf(world);
  write(world, { ...s, reviews: [...(s.reviews ?? []), r] });
}

/** Writes a season he finished in a chair on a team. */
export function noteSeason(world: LiveWorld, r: UserSeason): void {
  const s = userSecurityOf(world);
  write(world, { ...s, seasons: [...(s.seasons ?? []), r] });
}
