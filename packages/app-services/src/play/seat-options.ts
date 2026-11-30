// What the live seat needs from the world (G-79 host wiring): the head coach's trust in analytics and in the user
// (S5.3.3), each player's position group (S5.2.1) and composure (S5.2.2). Read at kickoff from the live world and the
// session's staff chart; nothing here is shown to the user.
//
// - analyticsTrust: the K2 profile tendency of the coach who holds game management on the session's chart (the head
//   coach on a seat team). The chart's members carry generated K2 profiles.
// - userTrust: his respect for the user (L1 relationship record, 0 to 100) over 100; no record reads 0.5, the neutral
//   default the relationship callers use.
// - groupOf: the person's playing position mapped to his room (world recruiting `groupOf`).
// - playerOf: composure is the D4 mental attribute over 100. The way a player is taught carries no style effect
//   (career seats `corr.styleMiss` = `corr.styleMatch`, fact F-seat-0002), so `learns` is a placeholder.
import type { seats } from '@gm/career';
import { staff as staffAi } from '@gm/coach-ai';
import { recruiting, type loop } from '@gm/world';
import { respectOf } from '../relationships/index.ts';
import type { LiveSeatOptions, SeatDay } from './gameday-seat.ts';

const NEUTRAL_TRUST = 0.5;

export function seatOptionsOf(world: loop.LiveWorld, day: SeatDay, userPersonId: number | null, chart: staffAi.StaffChart | null): Pick<LiveSeatOptions, 'headCoach' | 'groupOf' | 'playerOf'> {
  const hcPersonId = day.sheet.find((r) => r.role === 'head_coach')?.personId ?? null;
  const gmId = chart?.assignments[staffAi.DUTY.gameManagement]?.holderId ?? null;
  const member = chart?.members.find((m) => m.personId === hcPersonId) ?? chart?.members.find((m) => m.personId === gmId) ?? null;
  const analyticsTrust = member?.profile.tendencies.analyticsTrust;
  const respect = hcPersonId !== null && userPersonId !== null ? respectOf(world, hcPersonId, userPersonId) : undefined;
  const headCoach = analyticsTrust === undefined ? undefined : { analyticsTrust, userTrust: respect === undefined ? NEUTRAL_TRUST : respect / 100 };
  const groupOf = (playerId: number): string | undefined => {
    const pos = world.people.get(playerId)?.playing?.position;
    return pos ? recruiting.groupOf(pos) ?? undefined : undefined;
  };
  const playerOf = (playerId: number): seats.PlayerState | undefined => {
    const c = world.people.get(playerId)?.playing?.attributes['composure'];
    return c === undefined ? undefined : { playerId, composure: c / 100, learns: 'words' };
  };
  return { ...(headCoach ? { headCoach } : {}), groupOf, playerOf };
}
