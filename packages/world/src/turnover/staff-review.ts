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

export interface StaffReview {
  readonly areas: Readonly<Record<string, number>>;
  readonly overall: number;
  readonly decision: bossAi.OffseasonDecision;
}

/**
 * One assistant's season under his boss: S4.3.2 area ratings with the blame drift of a losing season, equal
 * family weights (SR-3), then the S4.5.1 decision with last season's overall when it was the same boss.
 */
export function reviewAssistant(b: bossAi.Boss, workerId: number, areasRaw: Readonly<Record<string, number>>, losingSeason: boolean, lastOverall: number | null, draws: bossAi.Draws): StaffReview {
  const trust = bossAi.B('trust_start_stranger');
  const drift = bossAi.blameDrift(trust, losingSeason);
  const areas: Record<string, number> = {};
  for (const f of Object.keys(areasRaw).sort()) areas[f] = bossAi.clamp(areasRaw[f]! - drift, 0, 100);
  const fams = Object.keys(areas);
  const overall = fams.reduce((s, f) => s + areas[f]!, 0) / fams.length;
  const decision = bossAi.offseasonDecision(b, {
    workerId, overall, lastOverall, trust, openSeatUp: null, bestOutsideScore: null, outsideOffer: false,
    seriousBreach: false, atTermLimit: false, raiseBudget: false, bossLeavingSeat: undefined,
  }, draws);
  return { areas, overall, decision };
}
