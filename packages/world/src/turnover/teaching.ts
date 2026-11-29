// Position coaching in the season-point development pass (D7.3.1, K2 `teaching`, E9.1.3). Each rostered
// player's coached attributes grow at his room coach's teaching multiplier: the holder of the team's
// position coach seat for his group (the special teams coordinator for specialists), or the side's
// coordinator, off his speciality, where the staff has no seat for the group. An open seat is a vacancy.
//
// - An AI coach teaches at his hidden K2 teaching value (truth, never shown), drawn once from a stream
//   keyed by him alone, the way his interview views and craft are (coaches.ts).
// - The user has no teaching value (E9.1.3 case 2). His term is built from the share of checks his own
//   practice choices passed this season against hidden truth (D7.3.1: 25 + 50 x share), which the
//   practice desk writes under `USER_TEACHING_KEY`; with nothing checked it is the constant 50.
// - Attention: players in the room per coach, the room coach plus his held assistants (D7.3.1).
// The result is seen only as change: on film, in observed grades, in his room's record over seasons.
import { stream } from '@gm/engine-core';
import { development } from '@gm/league';
import type { JobRecord } from '@gm/schema';
import type { LiveWorld } from '../loop/types.ts';
import { param } from './params.ts';

export const STREAM_TEACHING = 'world.coachTeaching';

/** `LiveWorld.systemState` key: the user's teaching checks this season, by position group. */
export const USER_TEACHING_KEY = 'teaching.user';

export interface RoomChecks { readonly checks: number; readonly passed: number }
export interface UserTeachingState {
  readonly seasonYear: number;
  /** Position group (schema `PositionGroup`) to the checks his choices in that room's periods passed. */
  readonly rooms: Readonly<Record<string, RoomChecks>>;
}

/** World position codes to the rooms that teach them (schema `PositionGroup`), as the people module groups them. */
export const ROOM_OF_POSITION: Readonly<Record<string, string>> = {
  QB: 'QB', RB: 'RB', HB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE', T: 'OL', G: 'OL', C: 'OL', OT: 'OL', OG: 'OL', LT: 'OL', RT: 'OL', LG: 'OL', RG: 'OL', OL: 'OL', IOL: 'OL',
  DE: 'DL', DT: 'DL', NT: 'DL', DL: 'DL', IDL: 'DL', EDGE: 'DL', OLB: 'LB', ILB: 'LB', MLB: 'LB', LB: 'LB', WLB: 'LB', SLB: 'LB',
  CB: 'DB', NB: 'DB', DB: 'DB', FS: 'DB', SS: 'DB', S: 'DB', K: 'specialists', PK: 'specialists', P: 'specialists', LS: 'specialists',
};

export function roomOf(position: string | undefined): string | null {
  return (position && ROOM_OF_POSITION[position]) || null;
}

const OFFENSE_ROOMS = new Set(['QB', 'RB', 'WR', 'TE', 'OL']);
const HELPER_SEATS = new Set(['pos:assistant_position_coach', 'pos:graduate_assistant', 'pos:coaching_assistant', 'pos:senior_assistant', 'pos:special_teams_assistant']);

/** The seat that owns a room on a staff chart. */
function roomSeatId(room: string): string {
  return room === 'specialists' ? 'pos:special_teams_coordinator' : `pos:position_coach.${room.toLowerCase()}`;
}

/** The coordinator who covers a room his staff has no seat for (off his speciality). */
function coverSeatId(room: string): string {
  return room === 'specialists' ? 'pos:head_coach' : OFFENSE_ROOMS.has(room) ? 'pos:offensive_coordinator' : 'pos:defensive_coordinator';
}

/** An AI coach's hidden K2 teaching value on the 0 to 100 term scale (truth, never shown). Null for the user. */
export function coachTeachingTerm(world: LiveWorld, personId: number): number | null {
  if (personId === world.userPersonId) return null;
  const z = stream(world.seed, STREAM_TEACHING, [personId]).normal();
  const n = development.devNumbers();
  const mid = development.num(n, 'teaching.termMid');
  const half = development.num(n, 'teaching.termHalfRange');
  const term = mid + (half * z) / param('teaching.zAtScaleEdge');
  return Math.min(mid + half, Math.max(mid - half, term));
}

export function userTeachingOf(world: LiveWorld): UserTeachingState | null {
  return (world.systemState.get(USER_TEACHING_KEY) as UserTeachingState | undefined) ?? null;
}

/** Adds checks to the user's room record for this season (a new season starts it again). */
export function recordUserTeaching(world: LiveWorld, room: string, checks: number, passed: number): void {
  if (checks <= 0) return;
  const year = world.date.seasonYear;
  const now = userTeachingOf(world);
  const rooms: Record<string, RoomChecks> = now && now.seasonYear === year ? { ...now.rooms } : {};
  const r = rooms[room] ?? { checks: 0, passed: 0 };
  rooms[room] = { checks: r.checks + checks, passed: r.passed + passed };
  world.systemState.set(USER_TEACHING_KEY, { seasonYear: year, rooms });
}

/** The share of the user's checks passed in a room this season, or null with nothing checked. */
export function userRoomShare(world: LiveWorld, room: string): number | null {
  const s = userTeachingOf(world);
  if (!s || s.seasonYear !== world.date.seasonYear) return null;
  const r = s.rooms[room];
  return r && r.checks > 0 ? r.passed / r.checks : null;
}

export interface RoomTeaching {
  readonly room: string;
  /** The coach teaching the room, or null for a vacancy or no staff. */
  readonly coachId: number | null;
  readonly multiplier: number;
}

/**
 * The teaching multiplier of every room on one team (D7.3.1), from its staff chart and roster. A team
 * with no seat for the room and no covering coordinator (no staff modelled) teaches at 1.
 */
export function teamRooms(world: LiveWorld, teamId: number, jobsOfTeam: readonly JobRecord[], players: readonly number[]): Map<string, RoomTeaching> {
  const n = development.devNumbers();
  const count = new Map<string, number>();
  for (const id of players) {
    const r = roomOf(world.people.get(id)?.playing?.position);
    if (r) count.set(r, (count.get(r) ?? 0) + 1);
  }
  const out = new Map<string, RoomTeaching>();
  for (const room of [...count.keys()].sort()) {
    const own = jobsOfTeam.find((j) => j.positionId === roomSeatId(room));
    const helpers = jobsOfTeam.filter((j) => HELPER_SEATS.has(j.positionId) && j.positionGroup === room && j.holderPersonId !== null).length;
    let coachId: number | null = null;
    let fit = true;
    if (own) {
      coachId = own.holderPersonId;
      if (coachId === null) { out.set(room, { room, coachId: null, multiplier: development.vacancyMultiplier(n) }); continue; }
    } else {
      const cover = jobsOfTeam.find((j) => j.positionId === coverSeatId(room) && j.holderPersonId !== null);
      if (!cover) { out.set(room, { room, coachId: null, multiplier: 1 }); continue; }
      coachId = cover.holderPersonId!;
      fit = false;
    }
    const term = coachId === world.userPersonId
      ? development.userTeachingTerm(n, userRoomShare(world, room))
      : coachTeachingTerm(world, coachId)!;
    const multiplier = development.teachingMultiplier(n, {
      term, specialityCovers: fit, playersPerCoach: (count.get(room) ?? 0) / (1 + helpers), trust: 0,
    });
    out.set(room, { room, coachId, multiplier });
  }
  return out;
}

/** Each rostered player's teaching multiplier for the year, from his team's room (D7.3.1). Players not on a roster get none. */
export function teachingByPlayer(world: LiveWorld): Map<number, number> {
  const jobsBy = new Map<number, JobRecord[]>();
  for (const j of [...world.jobs.values()].sort((a, b) => a.id - b.id)) {
    const l = jobsBy.get(j.teamId);
    if (l) l.push(j); else jobsBy.set(j.teamId, [j]);
  }
  const out = new Map<number, number>();
  for (const [teamId, ids] of [...world.rosters].sort((a, b) => a[0] - b[0])) {
    const rooms = teamRooms(world, teamId, jobsBy.get(teamId) ?? [], ids);
    for (const id of ids) {
      const r = roomOf(world.people.get(id)?.playing?.position);
      const m = r ? rooms.get(r)?.multiplier : undefined;
      if (m !== undefined) out.set(id, m);
    }
  }
  return out;
}
