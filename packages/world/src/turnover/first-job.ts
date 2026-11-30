// The user's first job comes by fit, not by a slot (Marlon 2026-11-29 12:27 and 12:29 UTC: "start at the lowest
// possible play calling position at the lowest possible level", "whoever hired me for whatever position ... is doing
// it because I match not just because the game needs someone to start").
//
// Reading taken (coordinator decision card, recommended option), then moved one rung down on the sources
// (2026-11-29, F-first-hire-0005): a brand-new coach is almost never hired straight into a coordinator chair, so the
// first job is a position coach's chair under a coordinator who calls plays, at the lowest level the world holds,
// low-resource programs first. Calling plays comes with the coordinator chair, the way real coaches get there. Those chairs open at career start (their holders move on to the coach pool, as at any offseason)
// and are held for him (`userJobsOf().held`). He applies, sits the panel's interview with his own answers, and the
// same fit search every AI candidate meets decides (coaches.ts userJobsPass, career/interviews runSearch). Only an
// offer he accepts seats him. The panel can pick someone else; the chairs it fills from the pool are real hires.
//
// "Lowest level" is read from the world's own structure, never a level word (P1.1.2): competitions ranked by their
// teams' mean prestige, lowest first (the second college division sits below the first in every world that has it).
import { positions } from '@gm/career';
import { stream } from '@gm/engine-core';
import type { JobRecord } from '@gm/schema';
import { COACH_POOL } from '../generation/placement.ts';
import { param as genParam } from '../generation/params.ts';
import { isActive } from '../loop/lifecycle.ts';
import type { LiveWorld } from '../loop/types.ts';
import { STREAM_COACHES, USER_HOLD_PASSES, USER_JOBS_KEY, coachState, startHeadState, userJobsOf, type HeldChair } from './coaches.ts';
import { userTies } from './user-ties.ts';
import { seatableCompetitionIds } from './binding.ts';

/** The last finished season of the world's record (the year before the current one when none is kept). */
function lastSeasonOf(world: LiveWorld): number {
  return world.seasons.length === 0 ? world.date.seasonYear - 1 : world.seasons[world.seasons.length - 1]!.seasonYear;
}

const HEAD = 'pos:head_coach';
/**
 * The first job's kind: a position coach under a play-calling coordinator. Sourced (facts/first-hire.json
 * F-first-hire-0005): Division III coordinators are rarely first-time coaches (1 of 43 sampled hires, 2.3%); nearly
 * half are position coaches promoted on the same staff, most of the rest position coaches or coordinators elsewhere.
 */
export const FIRST_JOB_KIND = 'position_coach';
const BANDS = ['low', 'middle', 'top'] as const;

/** Chairs offered to a new coach: at least this many, widening band then level until reached (Assumption: design value). */
export const FIRST_JOB_MIN_CHAIRS = 3;
/** Passes his first-job chairs stay held for him (twice an ordinary hold: a new coach has no other job to leave). */
export const FIRST_JOB_HOLD_PASSES = 2 * USER_HOLD_PASSES;

/** Competitions from the lowest level up: mean team prestige, then id (later-built divisions sit lower). */
export function competitionsLowestFirst(world: LiveWorld): number[] {
  const rows = world.competitions.map((c) => {
    const ts = c.teamIds.map((id) => world.teams.find((t) => t.id === id)).filter((t) => t !== undefined && isActive(world, t.id));
    const mean = ts.length === 0 ? Number.POSITIVE_INFINITY : ts.reduce((a, t) => a + t!.prestige, 0) / ts.length;
    return { id: c.id, mean };
  });
  return rows.sort((a, b) => a.mean - b.mean || b.id - a.id).map((r) => r.id);
}

/**
 * The competitions a new coach can start in, lowest first: `competitionsLowestFirst` kept to those with a season he
 * can play (`seatableCompetitionIds`). A lower subdivision with no season builder is skipped, never offered.
 */
export function seatableLowestFirst(world: LiveWorld): number[] {
  const ok = seatableCompetitionIds(world);
  return competitionsLowestFirst(world).filter((id) => ok.has(id));
}

/**
 * The chairs a new coach can be hired into: position coaches under a play-calling coordinator, at the lowest rung found in the
 * lowest competition; first those on a staff where someone he played for or worked with sits (strongest tie first),
 * then low-band teams first. Widens to the next band, then the next competition up, until at least
 * `min` chairs (or every play-calling chair at that rung) are found.
 */
export function firstJobChairs(world: LiveWorld, min = FIRST_JOB_MIN_CHAIRS, exclude: ReadonlySet<number> = new Set()): JobRecord[] {
  const out: JobRecord[] = [];
  const ties = userTies(world, lastSeasonOf(world));
  const reachBy = new Map<number, number>();
  const reach = (teamId: number): number => {
    let r = reachBy.get(teamId);
    if (r === undefined) {
      r = 0;
      for (const j of world.jobs.values()) if (j.teamId === teamId && j.holderPersonId !== null) r = Math.max(r, ties.get(j.holderPersonId) ?? 0);
      reachBy.set(teamId, r);
    }
    return r;
  };
  for (const compId of seatableLowestFirst(world)) {
    const comp = world.competitions.find((c) => c.id === compId)!;
    const teamIds = new Set(comp.teamIds.filter((id) => isActive(world, id)));
    // One rung below the play caller on the real path: a position coach on a side whose coordinator calls plays.
    const callSides = new Set<string>();
    for (const j of world.jobs.values()) if (teamIds.has(j.teamId) && j.callsPlays && j.positionId !== HEAD) callSides.add(`${j.teamId}:${j.side}`);
    const entry = [...world.jobs.values()].filter((j) => teamIds.has(j.teamId) && j.positionId !== HEAD && !exclude.has(j.id)
      && callSides.has(`${j.teamId}:${j.side}`) && positions.CATALOGUE.position(j.positionId).cascadeKind === FIRST_JOB_KIND);
    if (entry.length === 0) continue;
    const rung = Math.min(...entry.map((j) => j.rung));
    const atRung = entry.filter((j) => j.rung === rung);
    const bandOf = (teamId: number): number => BANDS.indexOf(world.teams.find((t) => t.id === teamId)!.resourceBand);
    // Who he knows first (facts/first-hire.json): chairs on a staff where someone he played for or worked with sits.
    const known = atRung.filter((j) => reach(j.teamId) > 0).sort((a, b) => reach(b.teamId) - reach(a.teamId) || bandOf(a.teamId) - bandOf(b.teamId) || a.teamId - b.teamId || a.id - b.id);
    out.push(...known);
    for (let band = 0; band < BANDS.length && out.length < min; band++) {
      out.push(...atRung.filter((j) => bandOf(j.teamId) === band && !known.includes(j)).sort((a, b) => a.teamId - b.teamId || a.id - b.id));
    }
    if (out.length >= min) break;
  }
  return out;
}

/**
 * Opens his first-job chairs and holds them for him: each holder moves on to the coach pool (his last rung noted,
 * as when any coach leaves a chair), and the chair waits for the user's application. Call once, after the user is
 * placed in the world and before the first pass. Returns the held chairs. When a hunt has run dry (every panel said
 * no), call it again with the chairs he already tried in `exclude`: the next chairs up the list open for him.
 */
export function openFirstJobs(world: LiveWorld, min = FIRST_JOB_MIN_CHAIRS, exclude: ReadonlySet<number> = new Set()): HeldChair[] {
  const user = world.userPersonId;
  if (user === null) throw new Error('openFirstJobs: the world has no user');
  if ([...world.jobs.values()].some((j) => j.holderPersonId === user)) throw new Error('openFirstJobs: the user already holds a job');
  const st = coachState(world);
  const s = userJobsOf(world);
  const chairs = firstJobChairs(world, min, exclude);
  const pool = world.pools.get(COACH_POOL) ?? [];
  for (const j of chairs) {
    const out = j.holderPersonId;
    world.jobs.set(j.id, { ...j, holderPersonId: null, holderSince: null, vacantSince: world.date, holding: 'permanent' });
    if (out === null) continue;
    // A coach who held other chairs keeps them; one left with none goes to the pool like any coach between jobs.
    if ([...world.jobs.values()].some((x) => x.holderPersonId === out)) continue;
    if (!pool.includes(out)) pool.push(out);
    st.careers.set(out, { lastRung: j.rung, side: j.side === 'defense' ? 'defense' : 'offense', outSince: world.date.seasonYear, leftTeam: j.teamId });
  }
  world.pools.set(COACH_POOL, pool);
  const held: HeldChair[] = chairs.map((j) => ({ seatId: j.id, teamId: j.teamId, untilTick: s.tick + FIRST_JOB_HOLD_PASSES }));
  const keep = s.held.filter((h) => !held.some((x) => x.seatId === h.seatId));
  world.systemState.set(USER_JOBS_KEY, { tick: s.tick, held: [...keep, ...held].sort((a, b) => a.seatId - b.seatId), applications: s.applications });
  return held;
}

/** A chair his creation named (E1.6.2 free choice): the head chair, or the coordinator chair of his side. */
export type NamedChair = { readonly kind: 'head_coach' } | { readonly kind: 'coordinator'; readonly side: 'offense' | 'defense' | 'special_teams' };

/** The job row of a named chair on a team: the head chair, or his side's play-calling chair below head (else its highest rung). */
export function namedChairOf(world: LiveWorld, teamId: number, chair: NamedChair): JobRecord | null {
  const rows = [...world.jobs.values()].filter((j) => j.teamId === teamId).sort((a, b) => a.id - b.id);
  if (chair.kind === 'head_coach') return rows.find((j) => j.positionId === HEAD) ?? null;
  const side = rows.filter((j) => j.positionId !== HEAD && j.side === chair.side);
  if (side.length === 0) return null;
  const top = Math.max(...side.map((j) => j.rung));
  return side.find((j) => j.callsPlays) ?? side.find((j) => j.rung === top)!;
}

/**
 * Seats the user in the chair his creation choices named (E1.6.2: a coordinator or head coach start at a chosen
 * team). The sitting holder leaves for the coach pool like any coach between jobs (E1.6.2 edge case: the displaced
 * head coach goes to the market). His contract length is drawn the way every staff hire's is (contract.staffMaxYears).
 * Call once, after the user is placed and before the first pass. Returns the chair and who left it.
 */
export function seatNamedFirstJob(world: LiveWorld, teamId: number, chair: NamedChair): { seatId: number; displacedPersonId: number | null } {
  const user = world.userPersonId;
  if (user === null) throw new Error('seatNamedFirstJob: the world has no user');
  if ([...world.jobs.values()].some((j) => j.holderPersonId === user)) throw new Error('seatNamedFirstJob: the user already holds a job');
  const j = namedChairOf(world, teamId, chair);
  if (!j) throw new Error(`seatNamedFirstJob: team ${teamId} has no ${chair.kind} chair`);
  const out = j.holderPersonId;
  const season = world.date.seasonYear;
  world.jobs.set(j.id, { ...j, holderPersonId: user, holderSince: world.date, vacantSince: null, holding: 'permanent' });
  const st = coachState(world);
  if (out !== null && ![...world.jobs.values()].some((x) => x.holderPersonId === out)) {
    const pool = world.pools.get(COACH_POOL) ?? [];
    if (!pool.includes(out)) pool.push(out);
    world.pools.set(COACH_POOL, pool);
    world.staffContractEndYear.delete(out);
    st.careers.set(out, { lastRung: j.rung, side: j.side === 'defense' ? 'defense' : 'offense', outSince: season });
  }
  world.staffContractEndYear.set(user, season - 1 + stream(world.seed, STREAM_COACHES, ['years', j.id, user, season]).int(1, genParam('contract.staffMaxYears')));
  if (j.positionId === HEAD) startHeadState(world, teamId, user);
  st.careers.set(user, { lastRung: j.rung, side: j.positionId === HEAD ? 'head_coach' : j.side === 'defense' ? 'defense' : j.side === 'special_teams' ? 'special_teams' : 'offense', outSince: null });
  return { seatId: j.id, displacedPersonId: out };
}
