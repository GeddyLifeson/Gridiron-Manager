// S4.3.2 and S4.5.1: each assistant's boss turns the season's graded staff work into an evaluation and an
// offseason decision (K6.5.2: the same procedure for every assistant, the user included; no is-user flag in the
// decision). The graded work is the career staff work week's record (S3.1.1), read through the binding's
// `workRecord` port; a world without that port (history runs, worlds with no career) reviews nobody here, so
// its streams and hashes do not move.
//
// The record is a running total per person and duty family. The season's work is the total now minus the total
// at the last review (kept in the coach state), so a review reads only the season just played.
//
// Assumptions (flagged; the turnover README lists them):
//   SR-1 the boss's S4.1.1 facets sit at the middle (50) and he holds no beliefs, as the staff work week grades
//        with (SW-2), until people carry X1 facets. His K2 profile is drawn on the same stream as there.
//   SR-2 trust: no boss-to-assistant trust is stored for world staffs yet (S4.2.1), so the review reads the
//        bible's start for a stranger (coach-ai boss `trust_start_stranger`, 20).
//   SR-3 the evaluation's duty families weigh equally (detail_focus has no weights without X1 facets).
//   SR-4 no promotion, outside offer, raise, breach or graduate-assistant term limit is decided here: promotions
//        come from the staff fills, term limits from the seat rows. The review keeps, reduces or lets go.
//   SR-5 an assistant with no held seat above him at the review (his bosses were let go that offseason) is not
//        reviewed; his work is still counted as seen, so the new boss judges him on the seasons under him only.
//   SR-6 the job's standard: the boss judges an assistant against what the competition's holders of the same job
//        turned in that season, not against one fixed mark for every job. Each area is placed against the
//        season's spread of that duty family and the overall against the spread of the same job title, both
//        put back on the competition's pooled grade scale (`jobStandard`). Without it the families graded only
//        by the boss (plan slice, coordinator public, staff management) sit at his neutral mark 60 (SR-1)
//        while truth-graded families sit at 80 to 90, so one floor cut the plan-slice-only seats every year
//        and almost never a coordinator or a film tagger.
//   SR-7 the boss's read of the season: the overall he acts on is the mark plus a normal read error (coach-ai
//        boss `season_read_sd`, 20 points), drawn on the review's stream. Without it grades follow a fixed
//        accuracy trait, so the first two-strike review let go every low grader at once (9.6%) and then almost
//        nobody (about 1% a year). Real firings are far less predictable: 24 of 34 in the tally came after a
//        winning year. The read error and the floor are fitted together to the tally's 4.3% and to its let-go
//        rate after a losing year being about twice that after a winning one (research/assistant-departures).
//   SR-8 offensive and defensive coordinators answer to their unit, not to the staff-work floor: a review below
//        the floor reduces their role but does not end their deal; the K7.6.1 unit review (coaches.ts TO-32) lets
//        them go. Every one of the 11 NFL offensive and defensive coordinators fired by head coaches who stayed
//        after the 2024 and 2025 seasons had a unit that did worse than the year before (F-assistant-review-0016),
//        while the work a boss grades them on (plan slice, coordinator public, staff management) sits at his
//        neutral mark (SR-1). Special teams coordinators answer to the season the same way (coaches.ts TO-33).
import { stream } from '@gm/engine-core';
import { boss as bossAi, profile } from '@gm/coach-ai';
import type { JobRecord } from '@gm/schema';
import type { LiveWorld } from '../loop/types.ts';

/** A person's running staff-work totals by duty family (n graded products, sum of grades 0 to 100). */
export type WorkTotals = Readonly<Record<string, { readonly n: number; readonly sum: number }>>;
/** Port: the running totals of one person, or null when he has none. Bound by the app (career.staffWork). */
export type WorkRecordPort = (world: LiveWorld, personId: number) => WorkTotals | null;

/** The season's area ratings: per family, the mean grade of products graded since the last review. */
export function seasonAreas(now: WorkTotals, before: WorkTotals | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of Object.keys(now).sort()) {
    const a = now[f]!, b = before?.[f] ?? { n: 0, sum: 0 };
    const n = a.n - b.n;
    if (n > 0) out[f] = (a.sum - b.sum) / n;
  }
  return out;
}

const MIDDLE_FACET = 50;
const STREAM_PROFILE = 'coachAI';

const roleOf = (j: JobRecord): profile.CoachRole => {
  if (j.rung === 7) return j.side === 'defense' ? 'defensiveCoordinator' : j.side === 'special_teams' ? 'specialTeamsCoordinator' : 'offensiveCoordinator';
  return j.rung >= 8 ? 'headCoach' : 'positionCoach';
};

/** The boss as coach-ai sees him (SR-1): the profile the staff work week judged with, middle facets. */
export function reviewingBoss(world: LiveWorld, level: 'pro' | 'college', bossJob: JobRecord, personId: number): bossAi.Boss {
  const p = profile.generateCoachProfile(
    { personId: `p${personId}`, level, role: roleOf(bossJob), age: 45, playedSide: null, seasonsCalling: bossJob.rung === 7 ? 3 : 0, seasonsAsHeadCoach: bossJob.rung >= 8 ? 3 : 0 },
    stream(world.seed, STREAM_PROFILE, ['staff_work_profile', personId]),
  );
  return {
    personId, profile: p, beliefs: {}, imported: false,
    facets: { standards: MIDDLE_FACET, delegation: MIDDLE_FACET, ego: MIDDLE_FACET, loyaltyToStaff: MIDDLE_FACET, hoursCulture: MIDDLE_FACET, detailFocus: {} },
  };
}

/** The held job a job reports to, walking up past empty or self-held rows (S4: the boss holds the seat above). */
export function bossJobOf(job: JobRecord, byId: ReadonlyMap<number, JobRecord>): JobRecord | null {
  let up = job.reportsToJobId === null ? undefined : byId.get(job.reportsToJobId);
  for (let i = 0; up && i <= byId.size; i++) {
    if (up.holderPersonId !== null && up.holderPersonId !== job.holderPersonId) return up;
    up = up.reportsToJobId === null ? undefined : byId.get(up.reportsToJobId);
  }
  return null;
}

/** A spread of grades: mean, population standard deviation, count and how many staffs it spans. */
export interface Spread { readonly mean: number; readonly sd: number; readonly n: number; readonly teams: number }

/**
 * Smallest group a boss reads as the job's standard (SR-6): at least this many holders on at least
 * STANDARD_MIN_TEAMS staffs (one staff's own people are not the competition's norm). Smaller groups are taken as
 * graded. Design values, no source.
 */
export const STANDARD_MIN_GROUP = 5;
export const STANDARD_MIN_TEAMS = 3;

export function spreadOf(xs: readonly number[], teams = 0): Spread {
  const n = xs.length;
  if (n === 0) return { mean: 0, sd: 0, n: 0, teams };
  const mean = xs.reduce((s, x) => s + x, 0) / n;
  return { mean, sd: Math.sqrt(xs.reduce((s, x) => s + (x - mean) * (x - mean), 0) / n), n, teams };
}

/** Places x against its group's spread, back on the pooled scale; unchanged when the group is too small or flat. */
export function placed(x: number, own: Spread | undefined, pooled: Spread): number {
  if (!own || own.n < STANDARD_MIN_GROUP || own.teams < STANDARD_MIN_TEAMS || own.sd <= 0 || pooled.sd <= 0) return x;
  return bossAi.clamp(pooled.mean + pooled.sd * (x - own.mean) / own.sd, 0, 100);
}

/** One reviewed assistant's season as the standard reads it: his job title and his areas after blame drift. */
export interface StandardEntry { readonly teamId: number; readonly job: string; readonly areas: Readonly<Record<string, number>> }

/** SR-6: how the competition's season turns an assistant's areas and overall into marks against his job's standard. */
export interface JobStandard {
  area(family: string, x: number): number;
  overall(job: string, x: number): number;
  /** The pooled spread of overalls every job is placed back onto. */
  readonly pooled: Spread;
}

const meanOf = (a: Readonly<Record<string, number>>): number => { const v = Object.values(a); return v.reduce((s, x) => s + x, 0) / v.length; };

/** The job's standard from every assistant's season in one competition (SR-6). */
export function jobStandard(entries: readonly StandardEntry[]): JobStandard {
  type G = { xs: number[]; teams: Set<number> };
  const add = (m: Map<string, G>, k: string, x: number, t: number): void => { const g = m.get(k) ?? m.set(k, { xs: [], teams: new Set() }).get(k)!; g.xs.push(x); g.teams.add(t); };
  const fam = new Map<string, G>(), job = new Map<string, G>(), allAreas: number[] = [], allOverall: number[] = [];
  for (const e of entries) {
    const fs = Object.keys(e.areas);
    if (fs.length === 0) continue;
    for (const f of fs) { add(fam, f, e.areas[f]!, e.teamId); allAreas.push(e.areas[f]!); }
    const o = meanOf(e.areas);
    add(job, e.job, o, e.teamId); allOverall.push(o);
  }
  const spreads = (m: Map<string, G>): Map<string, Spread> => new Map([...m].map(([k, g]) => [k, spreadOf(g.xs, g.teams.size)] as const));
  const famS = spreads(fam), jobS = spreads(job);
  const pa = spreadOf(allAreas), po = spreadOf(allOverall);
  return { area: (f, x) => placed(x, famS.get(f), pa), overall: (j, x) => placed(x, jobS.get(j), po), pooled: po };
}

/** S4.3.2 area ratings after the blame drift of a losing season (stranger trust, SR-2). */
export function driftedAreas(areasRaw: Readonly<Record<string, number>>, losingSeason: boolean): Record<string, number> {
  const drift = bossAi.blameDrift(bossAi.B('trust_start_stranger'), losingSeason);
  const areas: Record<string, number> = {};
  for (const f of Object.keys(areasRaw).sort()) areas[f] = bossAi.clamp(areasRaw[f]! - drift, 0, 100);
  return areas;
}

export interface StaffReview {
  readonly areas: Readonly<Record<string, number>>;
  readonly overall: number;
  readonly decision: bossAi.OffseasonDecision;
}

/**
 * One assistant's season under his boss: S4.3.2 area ratings with the blame drift of a losing season, equal
 * family weights (SR-3), each area and the overall marked against the job's standard when one is given (SR-6),
 * the boss's read error on the overall (SR-7), then the S4.5.1 decision with last season's overall when it was the same boss.
 */
/**
 * SR-9 founding history: the staffs a world starts with did not all arrive this year. At the world's first review
 * an assistant with no review on record (never the user, who starts his career that season) has worked last season under the same boss with chance
 * `coach.foundingSameBossShare`; that season's overall is the boss's read of a holder drawn from the job's own spread
 * (placed on the pooled scale, independent of this season's mark) plus the read error (SR-7). Without it the first
 * review lets nobody go and the second meets a staff where almost every assistant has two seasons under one boss
 * (93% against about 65% later), so it let go 8.2% against about 4% in later seasons.
 */
export function foundingLastOverall(standard: JobStandard, draws: bossAi.Draws): number {
  return bossAi.clamp(standard.pooled.mean + standard.pooled.sd * draws.normal(), 0, 100) + draws.normal() * bossAi.B('season_read_sd');
}

/** SR-8: seats whose holder the unit review judges instead of the staff-work floor. */
export const UNIT_JUDGED = new Set(['pos:offensive_coordinator', 'pos:defensive_coordinator', 'pos:special_teams_coordinator']);

export function reviewAssistant(b: bossAi.Boss, workerId: number, areasRaw: Readonly<Record<string, number>>, losingSeason: boolean, lastOverall: number | null, draws: bossAi.Draws, standard?: { readonly job: string; readonly of: JobStandard }): StaffReview {
  const trust = bossAi.B('trust_start_stranger');
  const drifted = driftedAreas(areasRaw, losingSeason);
  const raw = meanOf(drifted);
  const areas: Record<string, number> = {};
  for (const f of Object.keys(drifted)) areas[f] = standard ? standard.of.area(f, drifted[f]!) : drifted[f]!;
  const overall = (standard ? standard.of.overall(standard.job, raw) : raw) + draws.normal() * bossAi.B('season_read_sd');
  const decision = bossAi.offseasonDecision(b, {
    workerId, overall, lastOverall, trust, openSeatUp: null, bestOutsideScore: null, outsideOffer: false,
    seriousBreach: false, atTermLimit: false, raiseBudget: false, bossLeavingSeat: undefined,
  }, draws);
  return { areas, overall, decision };
}
