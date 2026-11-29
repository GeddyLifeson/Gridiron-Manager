// Medical, sports science and analytics staff as people (career-realism gap 5; D11.3, D10, H5, L4, L8.2.2,
// N2). The head athletic trainer, the team physician, the sports science director and the analytics
// director are generated people in their own chairs. What the medical process used to read from fixed
// numbers (how accurate the read is, how cautious the clearance is, whether an objection is written) now
// comes from the people in those chairs.
//
// Truth and what is shown (X1.3.1, MA-48): a profile is truth-class. Nobody sees `accuracy`, `caution` or
// `independence`. The coach knows these people by what they did: the clinical record below counts their
// clearances, early returns, re-injuries after their clearance, objections and times they gave way, and
// `describe` turns the counts into labels only once there are enough cases to say anything.
import { possible, type RandomStream, type TraitBlock } from '@gm/schema';
import { P } from './params.ts';
import type { MedicalCase, MedicalStaff } from './types.ts';

/** The four chairs (catalogue positions `pos:<role>`). */
export const CLINICAL_ROLES = ['head_athletic_trainer', 'team_physician', 'sports_science_director', 'analytics_director'] as const;
export type ClinicalRole = (typeof CLINICAL_ROLES)[number];

/** Catalogue position id of a chair. */
export const positionOfRole = (r: ClinicalRole): string => `pos:${r}`;

/** The role of a catalogue position id, or null when it is not one of the four chairs. */
export function roleOfPosition(positionId: string): ClinicalRole | null {
  for (const r of CLINICAL_ROLES) if (positionOfRole(r) === positionId) return r;
  return null;
}

/** Hidden working traits of one person in one of the chairs (truth-class, never shown). */
export interface ClinicianProfile {
  readonly personId: number;
  readonly role: ClinicalRole;
  /** 0 to 1: how close his reads sit to the truth (injury estimates, load reads, win chances). */
  readonly accuracy: number;
  /** 0 to 1: how much margin he wants before he says yes (clearance, a full practice, going for it). */
  readonly caution: number;
  /** 0 to 1: how firmly he holds his read when the coach leans on him (L8.2.2 "independence facet"). */
  readonly independence: number;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** A facet or value as a signed share: -1 at the bottom, 0 at the population mean, +1 at the top. */
function signed(map: Readonly<Record<string, number>> | undefined, key: string): number {
  const v = map?.[key];
  if (v === undefined) return 0;
  return Math.max(-1, Math.min(1, (v - P('clinic.facetMid')) / P('clinic.facetHalfRange')));
}

/**
 * Draw a profile once from the person's X1 traits and his own stream (keyed by person id, so it never
 * depends on the order people are met). Skill is not a trait: it is drawn as its own normal, nudged by
 * work habits. Caution leans on risk tolerance and patience; independence on candor, rule respect and
 * the independence value.
 */
export function clinicianProfile(personId: number, role: ClinicalRole, traits: TraitBlock | null, s: RandomStream): ClinicianProfile {
  const f = traits?.facets, v = traits?.values;
  const zSkill = s.normal(), zCaution = s.normal(), zInd = s.normal();
  const accuracy = P('clinic.accuracyMean') + P('clinic.accuracySd') * zSkill + P('clinic.accuracyWorkHabits') * signed(f, 'work_habits');
  const caution = P('clinic.cautionMean') + P('clinic.cautionSd') * zCaution
    - P('clinic.cautionRisk') * signed(f, 'risk_tolerance') + P('clinic.cautionPatience') * signed(f, 'patience');
  const independence = P('clinic.independenceMean') + P('clinic.independenceSd') * zInd
    + P('clinic.independenceTrait') * (signed(f, 'candor') + signed(f, 'rule_respect') + signed(v, 'independence')) / P('clinic.independenceTraitCount');
  return { personId, role, accuracy: clamp01(accuracy), caution: clamp01(caution), independence: clamp01(independence) };
}

/** What an empty chair reads as (the old fixed staff): middle skill and middle caution. */
export function vacantProfile(role: ClinicalRole): ClinicianProfile {
  return { personId: 0, role, accuracy: P('clinic.vacantAccuracy'), caution: P('clinic.vacantCaution'), independence: P('clinic.vacantIndependence') };
}

/** The club's medical people for one case or day: the two chairs plus the league's consultants. */
export interface MedicalTeam {
  readonly trainer: ClinicianProfile | null;
  readonly physician: ClinicianProfile | null;
  readonly consultantIds: readonly number[];
}

/**
 * The medical process's staff view from the people in the chairs. The read is a blend: the trainer sees
 * the player every day and makes the sideline read, the physician reads the imaging and makes the call.
 * Clearance caution is the physician's alone (D11.3.1: doctors clear).
 */
export function medicalStaffOf(team: MedicalTeam): MedicalStaff {
  const t = team.trainer ?? vacantProfile('head_athletic_trainer');
  const d = team.physician ?? vacantProfile('team_physician');
  const w = P('clinic.physicianReadWeight');
  return {
    physicianId: team.physician?.personId ?? 0,
    trainerId: team.trainer?.personId ?? 0,
    consultantIds: team.consultantIds,
    diagnosticAccuracy: clamp01(w * d.accuracy + (1 - w) * t.accuracy),
    caution: d.caution,
  };
}

// ---------- pressure and objections (D11.3.3, H5.3.1, L8.2.2) ----------

/** How he answers when the coach presses on a return (L8.2.2): agrees, pushes back in the room, or in writing. */
export type PressAnswer = 'agrees' | 'disagrees' | 'objects_in_writing';

/**
 * The gap between what the coach wants and the medical read, 0 to 1: 1 when the player is not cleared,
 * the limits share when he is cleared with limits, 0 when cleared. A protocol case is always 1.
 */
export function pressGap(c: MedicalCase): number {
  if (c.protocol && !c.protocol.cleared) return 1;
  if (c.shown.state === 'not_cleared') return 1;
  if (c.shown.state === 'cleared_with_limits') return P('clinic.gapWithLimits');
  return 0;
}

/**
 * L8.2.2: chance of a written objection. Zero below a small gap, rising to the starting 80 percent when the
 * player is not cleared, higher with an independent person. No relationship lowers it when the player is
 * not cleared (the bible's "lower by nothing").
 */
export function objectionChance(p: ClinicianProfile, gap: number): number {
  const g = clamp01(gap);
  if (g < P('clinic.gapSmall')) return 0;
  const base = P('clinic.objectionAtFullGap') * (g - P('clinic.gapSmall')) / (1 - P('clinic.gapSmall'));
  return possible(clamp01(base + P('clinic.objectionIndependence') * (p.independence - P('clinic.independenceMean'))));
}

/** Chance he gives way when leaned on (the D11.3.3 bar moves): only a person low on independence does. */
export function yieldChance(p: ClinicianProfile): number {
  return possible(clamp01(P('clinic.yieldBase') * (1 - p.independence)));
}

/**
 * One answer to one press. A protocol or structural case never moves (D11.3.3); the person can still
 * agree to "look again" but `yields` stays false. The draw order is fixed: objection, then yield.
 */
export function answerPress(p: ClinicianProfile, c: MedicalCase, s: RandomStream): { answer: PressAnswer; yields: boolean } {
  const gap = pressGap(c);
  const writes = s.chance(objectionChance(p, gap));
  const gives = s.chance(yieldChance(p));
  const movable = !(c.protocol && !c.protocol.cleared) && !c.structural;
  if (writes) return { answer: 'objects_in_writing', yields: false };
  if (gives && movable) return { answer: 'agrees', yields: true };
  return { answer: gap > 0 ? 'disagrees' : 'agrees', yields: false };
}

// ---------- demonstrated record (X1.3.1: people are known by what they did) ----------

/** Counts kept per person over his career in the chairs. All public to his own employer. */
export interface ClinicalRecord {
  readonly personId: number;
  readonly role: ClinicalRole;
  /** Cases he cleared (physician) or ran rehab on (trainer). */
  readonly cleared: number;
  /** Of those, returned before the true recovery point (shows later as re-injuries and slow returns). */
  readonly earlyReturns: number;
  /** Sum over cleared cases of (days out / catalogue median days): above 1 x cleared = slower than typical. */
  readonly daysOutRatioSum: number;
  readonly pressed: number;
  readonly gaveWay: number;
  readonly objections: number;
  /** Sports science: load reads given, and red reads followed by a soft-tissue injury inside the window. */
  readonly loadReads: number;
  readonly loadMisses: number;
  /** Analytics: recommendations given and how many the coach followed. */
  readonly calls: number;
  readonly callsFollowed: number;
}

export function emptyRecord(personId: number, role: ClinicalRole): ClinicalRecord {
  return { personId, role, cleared: 0, earlyReturns: 0, daysOutRatioSum: 0, pressed: 0, gaveWay: 0, objections: 0, loadReads: 0, loadMisses: 0, calls: 0, callsFollowed: 0 };
}

/** A clearance: days out against the days the injury needed, and whether he went back too soon. */
export function recordClearance(r: ClinicalRecord, daysOut: number, neededDays: number, early: boolean): ClinicalRecord {
  const ratio = neededDays > 0 ? daysOut / neededDays : 1;
  return { ...r, cleared: r.cleared + 1, daysOutRatioSum: r.daysOutRatioSum + ratio, earlyReturns: r.earlyReturns + (early ? 1 : 0) };
}

export function recordPress(r: ClinicalRecord, a: { answer: PressAnswer; yields: boolean }): ClinicalRecord {
  return { ...r, pressed: r.pressed + 1, gaveWay: r.gaveWay + (a.yields ? 1 : 0), objections: r.objections + (a.answer === 'objects_in_writing' ? 1 : 0) };
}

/** Behaviour labels the coach can read (X2 style). Each needs a minimum sample before it shows. */
export type RecordLabel = 'returns_players_early' | 'returns_players_late' | 'clears_players_too_soon' | 'holds_his_ground' | 'gives_way_under_pressure'
  | 'puts_objections_in_writing' | 'load_reads_hold_up' | 'load_reads_miss';

/** Labels earned so far, against league means passed in by the caller (the world's running rates). */
export function describe(r: ClinicalRecord, league: { readonly daysOutRatio: number; readonly earlyShare: number; readonly loadMissShare: number }): RecordLabel[] {
  const out: RecordLabel[] = [];
  const n = r.cleared;
  if (n >= P('clinic.labelMinCases')) {
    const ratio = r.daysOutRatioSum / n;
    if (ratio < league.daysOutRatio - P('clinic.labelRatioBand')) out.push('returns_players_early');
    if (ratio > league.daysOutRatio + P('clinic.labelRatioBand')) out.push('returns_players_late');
    if (r.earlyReturns / n > league.earlyShare + P('clinic.labelShareBand')) out.push('clears_players_too_soon');
  }
  if (r.pressed >= P('clinic.labelMinPresses')) {
    const gave = r.gaveWay / r.pressed;
    if (gave <= P('clinic.labelHoldsMax')) out.push('holds_his_ground');
    if (gave >= P('clinic.labelGivesMin')) out.push('gives_way_under_pressure');
    if (r.objections / r.pressed >= P('clinic.labelWritesMin')) out.push('puts_objections_in_writing');
  }
  if (r.loadReads >= P('clinic.labelMinCases')) {
    const miss = r.loadMisses / r.loadReads;
    if (miss < league.loadMissShare - P('clinic.labelShareBand')) out.push('load_reads_hold_up');
    if (miss > league.loadMissShare + P('clinic.labelShareBand')) out.push('load_reads_miss');
  }
  return out;
}

// ---------- sports science: the load read (D10, H3) ----------

export type LoadBand = 'green' | 'amber' | 'red';

/** Sports science's read of one player's week: estimated load share of his tolerance, band, and advice. */
export interface LoadRead {
  readonly estimatedShare: number;
  readonly band: LoadBand;
  readonly advice: 'full' | 'cap_reps' | 'rest_day';
}

/**
 * D10 practice planning: the player's projected load against his tolerance as the sports science staff
 * estimates it. The estimate carries his error (smaller with skill); a cautious director draws the amber
 * and red lines lower. The true share is the player's acute:chronic workload ratio (D10 load this week over his recent average), computed by the caller; the bands are the published 1.3 and 1.5 lines (F-medcal-0007).
 */
export function loadRead(p: ClinicianProfile | null, trueShare: number, s: RandomStream): LoadRead {
  const who = p ?? vacantProfile('sports_science_director');
  const sd = P('clinic.loadErrMax') - (P('clinic.loadErrMax') - P('clinic.loadErrMin')) * who.accuracy;
  const est = Math.max(0, trueShare * (1 + sd * s.normal()));
  const shift = P('clinic.loadCautionShift') * (who.caution - P('clinic.cautionMean'));
  const band: LoadBand = est >= P('clinic.loadRed') - shift ? 'red' : est >= P('clinic.loadAmber') - shift ? 'amber' : 'green';
  return { estimatedShare: est, band, advice: band === 'red' ? 'rest_day' : band === 'amber' ? 'cap_reps' : 'full' };
}

// ---------- analytics: the decision read (N2, I5 fourth down) ----------

/** One option the analytics director weighs, with the true win chance after it (from the engine's own odds). */
export interface OptionTruth { readonly id: string; readonly winChance: number }

export interface AnalyticsRead {
  /** His estimate per option, same order as given. */
  readonly estimates: readonly { readonly id: string; readonly winChance: number }[];
  readonly recommend: string;
  /** Estimated edge of the pick over the next best, in win-chance points (0 to 1). */
  readonly edge: number;
}

/**
 * His read of a decision: each option's true win chance plus his error (smaller with skill), and a lean
 * toward the safer option when cautious (`safeId`, e.g. the punt or the kick). Draws one normal per
 * option, in the order given.
 */
export function analyticsRead(p: ClinicianProfile | null, options: readonly OptionTruth[], safeId: string | null, s: RandomStream): AnalyticsRead {
  if (options.length === 0) throw new Error('league.medical: analyticsRead needs at least one option');
  const who = p ?? vacantProfile('analytics_director');
  const sd = P('clinic.winErrMax') - (P('clinic.winErrMax') - P('clinic.winErrMin')) * who.accuracy;
  const lean = P('clinic.safeLean') * (who.caution - P('clinic.cautionMean'));
  const estimates = options.map((o) => ({ id: o.id, winChance: clamp01(o.winChance + sd * s.normal()) }));
  const scored = estimates.map((e) => ({ id: e.id, score: e.winChance + (e.id === safeId ? lean : 0) }));
  const ranked = [...scored].sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1));
  const top = ranked[0]!, next = ranked[1];
  return { estimates, recommend: top.id, edge: next ? top.score - next.score : 0 };
}
