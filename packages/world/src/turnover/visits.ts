// Pre-draft facility visits by the clubs the user does not sit on (TO-41; M4.3.3; F-draft-circuit-0001/0002,
// 0010 to 0013). A visit allows interviews, physicals and written tests but no drills (0001 notes), so it adds no
// whole-player look (the career's DC-05). What it adds is an interview: a look at how the prospect thinks about
// football (mental attributes, D4) and what kind of person he is (character facets, D5). The interview tables
// live here so the user's visits (app-services play/visit-interviews.ts) and the AI clubs' visits ask the same
// questions with the same noise.
//
// Each AI club brings its own habitual number of non-local prospects (`clubVisitCount`, 0015), the top of its own
// board before the visits, and holds a local day for every local prospect (no cap, 0002): locals work out (0012,
// Verified) and meet the staff (0013, Verified). Its interviewers ask the three lines the M4.3.3 decision names (DC-09). Truth is read only
// through `scouting.observe` (MA-48).
import { stream } from '@gm/engine-core';
import { development } from '@gm/league';
import { scouting } from '@gm/people';
import type { LiveWorld } from '../loop/types.ts';
import { isLocalTo } from './metro.ts';
import { param } from './params.ts';
import type { CircuitCalendar } from './circuit.ts';

/** The six lines of questioning (M4.3.3 "3 of 6 lines"; rule 2 names board work and bad-play review). */
export const INTERVIEW_LINES = ['board', 'film_review', 'incident', 'install', 'work', 'team'] as const;
export type InterviewLine = (typeof INTERVIEW_LINES)[number];
/** M4.3.3 starting value: 3 of the 6 lines in one interview. */
export const LINES_PER_INTERVIEW = 3;
/** DC-09: the lines asked when nobody picks (the three the M4.3.3 decision names). AI clubs ask these. */
export const DEFAULT_LINES: readonly InterviewLine[] = ['board', 'film_review', 'incident'];

export interface InterviewKey { readonly kind: 'attribute' | 'facet'; readonly id: string }
const A = (id: string): InterviewKey => ({ kind: 'attribute', id });
const F = (id: string): InterviewKey => ({ kind: 'facet', id });

/** What each line samples (M4.3.3 rule 2; DC-08 for the four lines the rule does not spell out). */
export const LINE_SAMPLES: Readonly<Record<InterviewLine, readonly InterviewKey[]>> = {
  board: [A('football_intelligence'), A('play_recognition')],
  film_review: [A('composure'), F('coachability')],
  incident: [F('maturity'), F('discipline')],
  install: [A('processing_speed'), A('assignment_discipline')],
  work: [F('work_habits'), F('love_of_football')],
  team: [F('leadership'), F('team_orientation')],
};

/**
 * D5.1.1 rule 5: prospects present themselves well on these facets. The size is the applicant-versus-
 * non-applicant gap on personality scales (F-draft-circuit-0006) times the facet population sd (DC-10).
 */
export const PRESENTED_FACETS: ReadonlySet<string> = new Set(['work_habits', 'coachability', 'maturity']);
/** F-draft-circuit-0006 (1 of 3): applicants score 0.45 sd above non-applicants on conscientiousness (Birkeland 2006). */
export const PRESENTATION_SD = 0.45;
/** Facet population sd: the X1.2.1 default row 0:50:100 over `traitSideSdDivisor` 6 (people generator). */
export const FACET_SD = 50 / 6;

/** One interview look: an observed value with its evidence variance (never the truth). */
export interface InterviewLook { readonly kind: 'attribute' | 'facet'; readonly id: string; readonly value: number; readonly variance: number }

/**
 * Reported top-30 visits per club (F-draft-circuit-0015): WalterFootball 2025 (T30 tags, locals and duplicate
 * lines removed, all 32 clubs) and Pro Football Network 2026 (all 32 clubs), capped at the league's 30 (0001).
 * Reported counts are a floor (0010), so a club's habit is one of these 64 draws, not their mean.
 */
export const REPORTED_VISITS_PER_CLUB: readonly number[] = [
  22, 16, 13, 21, 19, 17, 13, 19, 14, 15, 15, 20, 16, 13, 0, 18, 16, 7, 2, 9, 11, 27, 15, 14, 14, 19, 30, 19, 15, 16, 22, 20,
  22, 26, 17, 15, 28, 17, 29, 19, 29, 28, 8, 29, 27, 22, 1, 22, 24, 20, 5, 30, 24, 26, 15, 22, 26, 29, 30, 23, 24, 25, 23, 25,
];

/**
 * How many non-locals a club brings in: a club habit, one draw from the reported table that holds for every
 * season (Steelers 'always use all 30', Packers about 30 a year 2018-2024, Jaguars and Rams near none in
 * 2025 and 2026: 0015 notes).
 */
export function clubVisitCount(world: LiveWorld, teamId: number): number {
  const u = stream(world.seed, 'world.turnover.visit_habit', [teamId]).uniform();
  return REPORTED_VISITS_PER_CLUB[Math.min(REPORTED_VISITS_PER_CLUB.length - 1, Math.floor(u * REPORTED_VISITS_PER_CLUB.length))]!;
}

/** The prospects one AI club sees at its facility this spring. */
export interface ClubVisits {
  /** Non-local prospects brought in on the 30 (top of the club's board, `clubVisitCount`). */
  readonly visits: ReadonlySet<number>;
  /** Local prospects at the club's local day (uncapped, F-draft-circuit-0002). */
  readonly locals: ReadonlySet<number>;
}

/** A prospect's school by the circuit calendar (his pro day's school), or null for one already in the entry pool. */
export function schoolsOf(cal: CircuitCalendar): ReadonlyMap<number, number> {
  const out = new Map<number, number>();
  for (const d of cal.days) for (const id of d.prospects) out.set(id, d.school);
  return out;
}

/**
 * Who a club brings in (TO-41): every local prospect to its local day, and the `clubVisitCount` non-locals its
 * board ranks highest before the visits (`boardOf`, the club's own grade; ties by id). Clubs bring in players
 * they may draft (Packers Wire 2025: visits for medicals and character on players they target); the top of its
 * own board is our reading of that. Capped by the league's 30 (the param's max).
 */
export function clubVisits(world: LiveWorld, teamId: number, prospects: readonly number[], schools: ReadonlyMap<number, number>, boardOf: (personId: number) => number): ClubVisits {
  const locals = new Set<number>();
  const others: { id: number; g: number }[] = [];
  for (const id of prospects) {
    if (isLocalTo(world, teamId, id, schools.get(id) ?? null)) locals.add(id);
    else others.push({ id, g: boardOf(id) });
  }
  others.sort((a, b) => b.g - a.g || a.id - b.id);
  return { visits: new Set(others.slice(0, clubVisitCount(world, teamId)).map((x) => x.id)), locals };
}

/** The interview keys the AI clubs ask about (DC-09 lines), in order. */
export const AI_KEYS: readonly InterviewKey[] = DEFAULT_LINES.flatMap((l) => LINE_SAMPLES[l]);

/**
 * One AI interview of a prospect by a club (one D6.4.2 interview unit per key, at the off-screen evaluator skill,
 * no lean on mental attributes, DC-10's lift on presented facets). `usualOf` gives each attribute's usual value
 * (the estimate mean the look is drawn against).
 */
export function aiInterview(world: LiveWorld, teamId: number, evaluator: number, personId: number, usualOf: (attribute: string) => number): readonly InterviewLook[] {
  const p = world.people.get(personId);
  if (!p?.playing) return [];
  const season = world.date.seasonYear;
  const out: InterviewLook[] = [];
  for (let i = 0; i < AI_KEYS.length; i++) {
    const k = AI_KEYS[i]!;
    const truth = k.kind === 'attribute' ? p.playing.attributes[k.id] : p.traitBlock?.facets[k.id];
    if (typeof truth !== 'number') continue;
    const obs = scouting.observe(truth, {
      attribute: k.id, source: 'interview', units: 1, date: world.date, evaluator: { id: evaluator, line: `team:${teamId}` },
      skill: param('grade.aiSkill'), estimateMean: k.kind === 'attribute' ? usualOf(k.id) : 50, opponent: null,
    }, scouting.NO_LEAN, stream(world.seed, 'world.turnover.visit', [teamId, personId, season, i]));
    out.push({ kind: k.kind, id: k.id, value: obs.value + (k.kind === 'facet' && PRESENTED_FACETS.has(k.id) ? PRESENTATION_SD * FACET_SD : 0), variance: obs.variance });
  }
  return out;
}

/**
 * The mental part of the whole-player value an interview speaks to (TO-41): the whole value is the mean of the
 * attributes the position works plus a speed term (development value.ts), so the sampled mental attributes the
 * position works make up `share` of it, each weighing 1/n. Returns the interview's look at that part (the mean of
 * the looks over n, with its variance) and the share, or null when it samples nothing the position works.
 */
export function mentalPart(position: string, looks: readonly InterviewLook[], usualOf: (attribute: string) => number): { readonly value: number; readonly variance: number; readonly prior: number; readonly share: number } | null {
  const worked = development.WORKED[development.familyOf(position)];
  const n = worked.length;
  let sum = 0, variance = 0, prior = 0, k = 0;
  for (const l of looks) {
    if (l.kind !== 'attribute' || !worked.includes(l.id as never)) continue;
    sum += l.value; variance += l.variance; prior += usualOf(l.id); k++;
  }
  if (k === 0) return null;
  return { value: sum / n, variance: variance / (n * n), prior: prior / n, share: k / n };
}

/**
 * The posterior of a whole value V = c + r given its prior (mean m0, variance v0), an optional look at V (film
 * and workouts: y, vy) and a look at the part c (yc, vc_obs). The prior splits V into independent parts with
 * c's prior mean `c0` and variance `share * v0` (attributes taken as alike and independent, so a part of k of the
 * n worked attributes carries k/n of the variance). With no look at c this is the plain precision update.
 */
export function partUpdate(m0: number, v0: number, c0: number, share: number, look: { readonly value: number; readonly variance: number } | null, part: { readonly value: number; readonly variance: number }): { mean: number; variance: number } {
  const vc = Math.max(1e-9, share * v0), vr = Math.max(1e-9, v0 - share * v0);
  const r0 = m0 - c0;
  const pf = look ? 1 / look.variance : 0;
  const yf = look ? look.value : 0;
  // Information form over (c, r): prior diag(1/vc, 1/vr); the V look adds pf to every cell; the part look adds to (c, c).
  const a = 1 / vc + pf + 1 / part.variance, b = pf, d = 1 / vr + pf;
  const hc = c0 / vc + pf * yf + part.value / part.variance, hr = r0 / vr + pf * yf;
  const det = a * d - b * b;
  const mc = (d * hc - b * hr) / det, mr = (a * hr - b * hc) / det;
  return { mean: mc + mr, variance: (d + a - 2 * b) / det };
}
