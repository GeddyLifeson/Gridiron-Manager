// The weekly roster meeting's log on the user's team (L5.2.3), kept so the "I will speak to the general manager"
// promise (L1.3.1) can be judged: the user raises a player in the roster meeting, and each player he argues for is a
// logged evaluation with a predicted role (L5.2.3; the gm.ts Evaluation shape). The caller passes the user's rung (player-talks userSeat). Pro only: L5.2.3 is a pro section,
// and college staffs have no general manager under these rules. Attended by the head coach or a delegate, and a
// coordinator sits in some (L5.2.3, L5 information rule), so the head coach and coordinators may raise players.
//
// Not wired here: the season-end comparison of predictions with snaps played (gm.scoreEvaluations) and the
// general manager's trust; the log keeps `actual: null` until that pass exists. No number is added in this file.
import { bosses } from '@gm/career';
import type { WorldDate } from '@gm/schema';
import type { loop } from '@gm/world';
import type { PlayerStanding } from './captains.ts';

export const ROSTER_MEETING_KEY = 'career.rosterMeeting';

export interface RaisedPlayer {
  readonly playerId: number;
  readonly date: WorldDate;
  readonly predicted: bosses.PredictedRole;
}

export interface RosterMeetingState { readonly v: 1; raised: RaisedPlayer[] }

export function rosterMeetingState(world: loop.LiveWorld): RosterMeetingState {
  let s = world.systemState.get(ROSTER_MEETING_KEY) as RosterMeetingState | undefined;
  if (!s) { s = { v: 1, raised: [] }; world.systemState.set(ROSTER_MEETING_KEY, s); }
  return s;
}

/** Whether the user's seat sits in the roster meeting (L5.2.3): pro, head coach or coordinator. */
export function attendsRosterMeeting(level: 'pro' | 'college', rung: string): boolean {
  return level === 'pro' && (rung === 'head_coach' || rung === 'coordinator');
}

/** The user raises one of his players in the roster meeting with the role he predicts for him (L5.2.3). */
export function raiseInRosterMeeting(world: loop.LiveWorld, level: 'pro' | 'college', rung: string, standings: readonly PlayerStanding[], playerId: number, predicted: bosses.PredictedRole): RaisedPlayer {
  if (!attendsRosterMeeting(level, rung)) throw new Error('roster meeting: the user does not sit in a roster meeting (L5.2.3: pro, head coach or coordinator)');
  if (!standings.some((p) => p.id === playerId)) throw new Error(`roster meeting: ${playerId} is not on the roster`);
  if (!(bosses.PREDICTED_ROLES as readonly string[]).includes(predicted)) throw new Error(`roster meeting: unknown predicted role ${predicted}`);
  const row: RaisedPlayer = { playerId, date: world.date, predicted };
  rosterMeetingState(world).raised.push(row);
  return row;
}

/** True when he was raised on or after the date (same season, same day or later; or a later season). */
export function raisedSince(world: loop.LiveWorld, playerId: number, since: WorldDate): boolean {
  return rosterMeetingState(world).raised.some((r) => r.playerId === playerId
    && (r.date.seasonYear > since.seasonYear || (r.date.seasonYear === since.seasonYear && r.date.dayIndex >= since.dayIndex)));
}
