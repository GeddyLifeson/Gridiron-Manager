// One player's development year in order: rollover (age, growth, aging draw), then the D7.7.1
// windows. The world loop (G-81) owns the calendar and the streams; this is the per-person step it
// calls, and the headless default when no practice plan exists.
import type { AttributeId, DeterministicMath, PlayingBlock, RandomStream } from '@gm/schema';
import { agedIndex, agingRollover, applyAgingFraction, drawAgingYear, rolloverShare } from './aging.ts';
import { applyBody, applyBodyInPlace } from './body.ts';
import { COACHED, familyOf, type PositionFamily } from './classes.ts';
import { developSpan, developSpanInPlace, drawSurroundings, FACET, type MutableBlock } from './gain.ts';
import { HIDDEN } from './hidden.ts';
import { growBody } from './growth.ts';
import { num, type DevNumbers } from './params.ts';
import { defaultWeeklyReps, WINDOWS, type Role, type Window } from './reps.ts';

export interface PersonForDevelopment {
  readonly position: string;
  /** Age on September 1 of the season being entered (D1.1.1). */
  readonly ageYears: number;
  readonly playing: PlayingBlock;
  readonly facets: Readonly<Record<string, number>>;
}

/**
 * Offseason rollover for one player: grow the body (to 23), draw and apply the rollover share of the
 * year's aging, draw this year's surroundings multiplier, and reapply body factors.
 */
export function rollover(n: DevNumbers, math: DeterministicMath, who: PersonForDevelopment, stream: RandomStream, heavyLoadLastSeason = false): PlayingBlock {
  const family = familyOf(who.position);
  const body = growBody(n, who.playing, who.ageYears, family);
  const grown: PlayingBlock = { ...who.playing, heightIn: body.heightIn, weightLb: body.weightLb };
  const aged = agingRollover(n, grown, family, who.ageYears, stream, heavyLoadLastSeason);
  const year: PlayingBlock = { ...aged, hidden: { ...aged.hidden, [HIDDEN.surroundings]: drawSurroundings(n, math, stream) } };
  return applyBody(n, year, who.ageYears, family);
}

/** One in-season month of aging (D8.2.1: one eighth of the year), with body factors reapplied. */
export function agingMonth(n: DevNumbers, p: PlayingBlock, ageYears: number, family: PositionFamily): PlayingBlock {
  return applyBody(n, applyAgingFraction(n, p, num(n, 'aging.monthlyShare')), ageYears, family);
}

export interface WindowPlan {
  readonly window: Window;
  readonly weeks: number;
  /** Credited reps per week; omitted = default reps for the role (headless and AI fallback). */
  readonly reps?: Readonly<Partial<Record<AttributeId, number>>>;
  readonly role: Role;
  readonly teaching?: Readonly<Partial<Record<AttributeId, number>>>;
  readonly coachingPoints?: readonly AttributeId[];
  readonly freshness?: number;
}

/** The default year: offseason program, camp, season, time away (weeks from params). */
export function defaultYearPlan(n: DevNumbers, role: Role): WindowPlan[] {
  return WINDOWS.map((w) => ({ window: w, weeks: num(n, `year.weeks.${w}`), role }));
}

/**
 * The default year with the position coach's teaching multiplier (D7.3.1) on every attribute his room
 * coaches (`COACHED`), in each window he teaches: the offseason program, camp and the season, not time
 * away. A multiplier of exactly 1 and no in-season reps give the default plan unchanged.
 */
export function teachingYearPlan(n: DevNumbers, role: Role, position: string, multiplier: number, inSeasonReps?: Readonly<Partial<Record<AttributeId, number>>>): WindowPlan[] {
  let plan = defaultYearPlan(n, role);
  if (multiplier !== 1) {
    const teaching: Partial<Record<AttributeId, number>> = {};
    for (const a of COACHED[familyOf(position)]) teaching[a] = multiplier;
    plan = plan.map((w) => (w.window === 'away' ? w : { ...w, teaching }));
  }
  // D7.2.1: a season of real practice (the seat team's ledger) replaces the default in-season reps.
  if (inSeasonReps) plan = plan.map((w) => (w.window === 'inSeason' ? { ...w, reps: inSeasonReps } : w));
  return plan;
}

/**
 * A full development year for one player. `streamFor(i)` gives the stream for step i: 0 is the
 * rollover, 1.. the windows in order. In-season aging months are applied after the season window.
 */
export function developYear(n: DevNumbers, math: DeterministicMath, who: PersonForDevelopment, plan: readonly WindowPlan[], streamFor: (step: number) => RandomStream, heavyLoadLastSeason = false): PlayingBlock {
  // The same steps as rollover, developSpan and agingMonth in the same order, on one owned copy of the
  // block instead of a fresh copy per step (the per-step functions above are the reference; the step
  // tests hold the two paths equal).
  const family = familyOf(who.position);
  const stream0 = streamFor(0);
  const body = growBody(n, who.playing, who.ageYears, family);
  const p = {
    ...who.playing, heightIn: body.heightIn, weightLb: body.weightLb,
    attributes: { ...who.playing.attributes }, ceilings: { ...who.playing.ceilings }, tests: { ...who.playing.tests }, hidden: { ...who.playing.hidden },
  } as MutableBlock;
  p.hidden[HIDDEN.heavyLoad] = heavyLoadLastSeason ? 1 : 0;
  p.hidden[HIDDEN.agingYearDelta] = drawAgingYear(n, p, family, who.ageYears, stream0);
  p.hidden[HIDDEN.agingIndex] = agedIndex(n, p, rolloverShare(n));
  p.hidden[HIDDEN.surroundings] = drawSurroundings(n, math, stream0);
  applyBodyInPlace(n, p, who.ageYears, family);
  const months = num(n, 'aging.seasonMonths');
  const monthly = num(n, 'aging.monthlyShare');
  for (let i = 0; i < plan.length; i++) {
    const w = plan[i]!;
    const reps = w.reps ?? defaultWeeklyReps(n, family, w.window, w.role, who.facets[FACET.workEthic]);
    developSpanInPlace(n, math, p, {
      ageYears: who.ageYears, weeks: w.weeks, reps, teaching: w.teaching, coachingPoints: w.coachingPoints,
      freshness: w.freshness, facets: who.facets,
    }, streamFor(i + 1));
    if (w.window === 'inSeason') {
      for (let m = 0; m < months; m++) {
        p.hidden[HIDDEN.agingIndex] = agedIndex(n, p, monthly);
        applyBodyInPlace(n, p, who.ageYears, family);
      }
    }
  }
  return p;
}

/** The reference path of `developYear`, one fresh block per step (kept for the equality test). */
export function developYearByStep(n: DevNumbers, math: DeterministicMath, who: PersonForDevelopment, plan: readonly WindowPlan[], streamFor: (step: number) => RandomStream, heavyLoadLastSeason = false): PlayingBlock {
  const family = familyOf(who.position);
  let p = rollover(n, math, who, streamFor(0), heavyLoadLastSeason);
  plan.forEach((w, i) => {
    const reps = w.reps ?? defaultWeeklyReps(n, family, w.window, w.role, who.facets[FACET.workEthic]);
    p = developSpan(n, math, p, {
      ageYears: who.ageYears, weeks: w.weeks, reps, teaching: w.teaching, coachingPoints: w.coachingPoints,
      freshness: w.freshness, facets: who.facets,
    }, streamFor(i + 1));
    if (w.window === 'inSeason') {
      for (let m = 0; m < num(n, 'aging.seasonMonths'); m++) p = agingMonth(n, p, who.ageYears, family);
    }
  });
  return p;
}
