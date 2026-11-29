// Permission to interview (C11.6.1, L4.2.1, E2.4.2) for the user's job applications. A coach under contract
// with one club may talk to another only with his club's permission; by the league's rules a club may not
// block a head coach interview or a bona fide promotion, and may refuse a lateral one. The college record has
// no permission system (schools rely on buyouts, E3.3.4), so its rule set is empty and nothing is checked.
//
// The rules are the career staff module's `HiringRules`, read from the level table below until the rule
// dictionary carries the hiring keys (career/staff/keys.ts: "none is in the dictionary yet"). Each value
// cites its fact row in facts/coach-exit.json.
//
// AI coaches: their staff searches draw only from their own staff (promotions) and the unemployed pool, and
// head searches cannot be blocked, so no AI move ever needs a refusable permission; nothing here changes them.
//
// The candidate window (E2.3.1, `staff.candidateWindow`) is not applied: the user's chairs are held and
// applied for in the offseason, after his club's season is over, where the window is open in every state.
import { stream } from '@gm/engine-core';
import { staff as staffSearch } from '@gm/career';
import type { JobRecord } from '@gm/schema';
import type { LiveWorld } from '../loop/types.ts';
import { levelOfTeam } from './binding.ts';
import { param } from './params.ts';

const HEAD = 'pos:head_coach';
const STREAM_PERMISSION = 'world.turnover.userJobs.permission';

/** Hiring rule values by level (keys from career/staff/keys.ts), with the fact row behind each. */
const HIRING_VALUES: Readonly<Record<string, Readonly<Record<string, boolean>>>> = {
  pro: {
    [staffSearch.K.permissionRequired]: true, // F-coach-exit-0001
    [staffSearch.K.headCoachBlockForbidden]: true, // F-coach-exit-0002
    [staffSearch.K.promotionBlockForbidden]: true, // F-coach-exit-0003
    [staffSearch.K.lateralBlockAllowed]: true, // F-coach-exit-0004
  },
  college: {}, // F-coach-exit-0007: no permission system; buyouts in its place
};

export function hiringRulesOf(level: string | null): staffSearch.HiringRules {
  return staffSearch.hiringRulesFrom(level === null ? {} : HIRING_VALUES[level] ?? {});
}

/** The chair he holds that the permission is asked of: his highest, head coach first. */
function employerJob(world: LiveWorld, personId: number): JobRecord | null {
  let best: JobRecord | null = null;
  for (const j of world.jobs.values()) {
    if (j.holderPersonId !== personId) continue;
    const rank = (x: JobRecord): number => (x.positionId === HEAD ? Number.MAX_SAFE_INTEGER : x.rung);
    if (!best || rank(j) > rank(best) || (rank(j) === rank(best) && j.id < best.id)) best = j;
  }
  return best;
}

export interface PermissionRead {
  /** The league requires his club's permission for this interview. */
  readonly needed: boolean;
  readonly granted: boolean;
  readonly kind: staffSearch.MoveKind | null;
  /** Text key naming the rule (shown beside the answer). */
  readonly ruleText: string;
}

const FREE: PermissionRead = { needed: false, granted: true, kind: null, ruleText: 'staff.permission.none' };

/**
 * His club's answer to a request to interview him for `job` (L4.2.1). Not needed when he holds no chair, his
 * contract has run out (L4.2.5 edge case), the chair is on his own club, or his league has no permission
 * rule. Where the league lets the club refuse (a lateral move), the club refuses at the sourced share, drawn
 * on a stream keyed by the chair and season so a replay gives the same answer.
 */
export function userPermission(world: LiveWorld, user: number, job: JobRecord): PermissionRead {
  return permissionFor(world, user, job);
}

/**
 * The same answer for any coach under contract: used when the user, as a new head coach, hires the coaches
 * he named (E2.4.3 staff plan). The league rule is the same whoever asks (F-coach-exit-0001 to 0004), and a
 * refusable request is refused at the same sourced share (F-coach-exit-0011). Keyed by the chair, the coach
 * and the season, so the user's own requests keep their draws.
 */
export function permissionFor(world: LiveWorld, coach: number, job: JobRecord): PermissionRead {
  const user = coach;
  const mine = employerJob(world, user);
  if (!mine || mine.teamId === job.teamId) return FREE;
  const end = world.staffContractEndYear.get(user);
  if (end === undefined || end < world.date.seasonYear) return FREE;
  const rules = hiringRulesOf(levelOfTeam(world, mine.teamId));
  const kind = staffSearch.moveKind(mine.positionId === HEAD ? null : mine.rung, job.rung, job.positionId === HEAD);
  const rule = staffSearch.permissionRule(mine.positionId === HEAD && kind !== 'head_coach' ? 'lateral' : kind, rules);
  if (!rule.needed) return { ...FREE, kind };
  if (!rule.mayRefuse) return { needed: true, granted: true, kind, ruleText: rule.ruleText };
  const refuse = stream(world.seed, STREAM_PERMISSION, [job.id, user, world.date.seasonYear]).chance(param('user.lateralRefuseShare'));
  return { needed: true, granted: !refuse, kind, ruleText: rule.ruleText };
}
