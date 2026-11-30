// D11 bound to the live world: the weekly `health` step. Injuries from play arrive through the games step
// (GamePlayed.injuries, J10.6.1); each opens a league.medical case (G-33), and every world day advances the
// open cases (recovery, setbacks, the concussion protocol, hidden injuries found, the physician's state).
// The step keeps its state in `LiveWorld.systemState` and decides nothing medical itself: the numbers are
// league.medical's and the catalogue's. Nothing here invents an injury: a week whose games report none
// opens none, and the step counts the games that did not report so a run can say so.
import { stream } from '@gm/engine-core';
import { calendar, medical } from '@gm/league';
import type { PersonRecord, RuleSet, WorldDate } from '@gm/schema';
import { GAME_INJURIES_KEY, LATE_INJURIES_KEY, stashLateInjuries, type GameInjury, type LiveWorld, type StepContext, type StepHandler, type WeekInjuries } from '../loop/types.ts';
import { PLAYER_INJURED } from './events.ts';
import { param as loopParam } from '../loop/params.ts';
import { param } from './params.ts';

/** `LiveWorld.systemState` key of the health step's state. */
export const HEALTH_KEY = 'health';
/** J13 stream name of the medical draws (schema sim/random.ts lists `injury`). */
export const STREAM_HEALTH = 'injury';

/** What the world keeps about one person's past injuries: only what later medical draws or readers use. */
export interface InjuryHistory {
  /** Absolute days of known concussions within `history.concussionKeepDays` (D11.4.2 prior-concussion effect). */
  readonly concussionDays: readonly number[];
  /** Cases whose true course was major or season ending (D8.4.1 retirement, TO-05 reads it). */
  readonly majorInjuries: number;
  /** Season of the last season-ending case, or null. */
  readonly lastSeasonEnding: number | null;
  readonly injuries: number;
}

export interface HealthState {
  /** Open league.medical cases, in id order. Recovered cases leave; their person keeps an `InjuryHistory`. */
  readonly cases: readonly medical.MedicalCase[];
  /** Person id to history, as sorted entries (plain data for the world hash). */
  readonly history: readonly (readonly [number, InjuryHistory])[];
  /** Last absolute day the cases were advanced through, or null before the first pass. */
  readonly lastDay: number | null;
  readonly nextCaseId: number;
  /** Games played while bound whose port reported no injury list (placeholder rosters, reference resolver). */
  readonly unreportedGames: number;
  readonly reportedGames: number;
  readonly opened: number;
  /** Physician id to his clinical record (clearances, days out against need, early returns), sorted. Absent until one is credited. */
  readonly clinical?: readonly (readonly [number, medical.ClinicalRecord])[];
  /** Season whose camp injuries were drawn (camp.ts). Absent until the first draw, so worlds without one hash as before. */
  readonly campSeason?: number;
}

export function emptyHealth(): HealthState {
  return { cases: [], history: [], lastDay: null, nextCaseId: 1, unreportedGames: 0, reportedGames: 0, opened: 0 };
}

export function healthOf(world: LiveWorld): HealthState {
  return (world.systemState.get(HEALTH_KEY) as HealthState | undefined) ?? emptyHealth();
}

/** Open case of a person, or null. A person has at most one open case per injury; the first by id is returned. */
export function openCaseOf(world: LiveWorld, personId: number): medical.MedicalCase | null {
  return healthOf(world).cases.find((c) => c.personId === personId) ?? null;
}

/** The physician has not cleared him for any case the staff know of (D11.3.1). */
export function isOut(world: LiveWorld, personId: number): boolean {
  return healthOf(world).cases.some((c) => c.personId === personId && c.shown.known && c.shown.state === 'not_cleared');
}

export function injuryHistoryOf(world: LiveWorld, personId: number): InjuryHistory | null {
  return healthOf(world).history.find(([id]) => id === personId)?.[1] ?? null;
}

/** The medical rules the step reads, by level of the team's league. */
export type MedicalRulesFor = (level: 'pro' | 'college') => medical.MedicalRules;

export interface HealthBinding {
  /** D11.2.1 catalogue (football-content data/injuries/catalogue.json through `medical.catalogueFrom`). */
  readonly catalogue: medical.Catalogue;
  readonly rules: MedicalRulesFor;
  /** League level of a team (pro or college). */
  readonly levelOfTeam: (world: LiveWorld, teamId: number) => 'pro' | 'college';
}

/**
 * Medical rules from a rule-key reader. The `medical.*` keys are requested from G-10 and not in rules-data
 * yet; until they are, a missing key takes the value G-33 built and tested against (`FALLBACK_RULES`), and
 * `fallbackKeys` names every key read that way so a run can report it.
 */
export function medicalRulesFrom(level: 'pro' | 'college', read: (key: string) => number | string | boolean | undefined): { rules: medical.MedicalRules; fallbackKeys: string[] } {
  const fb = FALLBACK_RULES[level];
  const used: string[] = [];
  const values: Record<string, number | string | boolean> = {};
  for (const k of Object.keys(fb)) {
    const v = read(k);
    if (v === undefined) { values[k] = fb[k]!; used.push(k); } else values[k] = v;
  }
  // Report days: read only where a report is required (a level with rule `none` holds no such key).
  if (values['medical.injury_report_rule'] !== 'none' && values['medical.report_practice_days'] === undefined) {
    const days = read('medical.report_practice_days');
    if (days !== undefined) values['medical.report_practice_days'] = days;
  }
  // Injured reserve: held only where the league's rules hold the key (league.medical reads its absence as no list).
  const ir = read('roster.ir_min_games');
  if (ir !== undefined) values['roster.ir_min_games'] = ir;
  const rs: RuleSet = {
    id: `world.health.${level}`, level, seasonYear: 0,
    num: (k) => Number(need(values, k)), bool: (k) => { const v = need(values, k); return v === true || v === 1; }, opt: (k) => String(need(values, k)),
    keys: () => Object.keys(values).sort(),
  };
  return { rules: medical.medicalRules(rs), fallbackKeys: used.sort() };
}

function need(values: Record<string, number | string | boolean>, k: string): number | string | boolean {
  const v = values[k];
  if (v === undefined) throw new Error(`world.health: no rule ${k}`);
  return v;
}

/**
 * The values league.medical was built and tested with (packages/league/test/medical/helpers.ts, bible
 * D11.3.1, D11.4.2, D11.5.1, H5.2.1). Pro five-step protocol: F-injury-0001. The rest wait on G-10 fact
 * rows; a run that reads any of them says so. Not rule data: rules-data wins the day the keys land.
 */
export const FALLBACK_RULES: Readonly<Record<'pro' | 'college', Readonly<Record<string, number | string | boolean>>>> = {
  pro: {
    'medical.independent_authority': true, 'medical.concussion_protocol': 'league_five_step', 'medical.concussion_consultant_confirms': true,
    'medical.injury_report_rule': 'weekly_practice_and_status', 'medical.report_practice_days': 3,
  },
  college: {
    'medical.independent_authority': true, 'medical.concussion_protocol': 'graduated_six_stage', 'medical.concussion_consultant_confirms': false,
    'medical.injury_report_rule': 'none',
  },
};

/** Region to its severe catalogue row, for the long band of the seed (D11.2.1 rows; health param long.<region>). */
const SEVERE_ROW: Readonly<Record<string, string>> = { knee: 'acl_tear', calf: 'achilles_rupture', foot: 'lisfranc' };

/**
 * J10.6.1 region and severity seed to a D11 catalogue row and grade. The engine's regions are the
 * catalogue's report-level row ids; a region the catalogue lacks is `all_other`. The top `long.<region>` band
 * of the seed is a long injury: the region's severe row (top grade) where one exists, else the region row held
 * out `recoveryDays` (long.minDays to long.maxDays). Below it, the seed is spread back over 0 to 1 and, with
 * numeric grades, takes its equal band (grade 1 lowest), the same banding `drawRecoveryDays` uses.
 */
export function diagnosisOf(cat: medical.Catalogue, region: string, severitySeed: number): { typeId: string; grade: number | null; recoveryDays?: number } {
  const typeId = cat.has(region) ? region : 'all_other';
  const long = medical.isConcussion(typeId) ? 0 : longShare(typeId);
  let seed = severitySeed;
  if (long > 0 && seed >= 1 - long) {
    const into = (seed - (1 - long)) / long;
    const severe = SEVERE_ROW[typeId];
    if (severe && cat.has(severe)) { const g = medical.numericGrades(medical.row(cat, severe)); return { typeId: severe, grade: g.length ? g[g.length - 1]! : null }; }
    const g = medical.numericGrades(medical.row(cat, typeId));
    return { typeId, grade: g.length ? g[g.length - 1]! : null, recoveryDays: Math.round(param('long.minDays') + into * (param('long.maxDays') - param('long.minDays'))) };
  }
  if (long > 0) seed = seed / (1 - long);
  const grades = medical.numericGrades(medical.row(cat, typeId));
  if (grades.length === 0) return { typeId, grade: null };
  const i = Math.min(grades.length - 1, Math.max(0, Math.floor(seed * grades.length)));
  return { typeId, grade: grades[i]! };
}

function longShare(typeId: string): number {
  try { return param(`long.${typeId}`); } catch { return 0; }
}

/** Absolute day number of a world date (league calendar). */
export function dayOf(d: WorldDate): number {
  return calendar.fromWorldDate(d);
}

/** Stream of a clinician's hidden profile, keyed by person id (drawn the same however often it is read). */
export const STREAM_CLINICIAN = 'world.health.clinician';

/** The person in one of a team's medical or performance chairs (off-ladder seats), or null when empty. */
export function chairHolder(world: LiveWorld, teamId: number, role: medical.ClinicalRole): number | null {
  const pos = medical.positionOfRole(role);
  for (const s of [...world.offLadder.values()].sort((a, b) => a.seatId - b.seatId)) if (s.teamId === teamId && s.positionId === pos && s.holderPersonId !== null) return s.holderPersonId;
  return null;
}

/** Hidden profile of the person in a chair (truth-class), or null when the chair is empty. */
export function clinicianOf(world: LiveWorld, teamId: number, role: medical.ClinicalRole): medical.ClinicianProfile | null {
  const id = chairHolder(world, teamId, role);
  if (id === null) return null;
  return medical.clinicianProfile(id, role, world.people.get(id)?.traitBlock ?? null, stream(world.seed, STREAM_CLINICIAN, [id]));
}

/** The team's medical people (D11.3, L4): its head athletic trainer and head team physician. Empty chairs read as the old middle staff. */
export function staff(world: LiveWorld, teamId: number): medical.MedicalStaff {
  return medical.medicalStaffOf({ trainer: clinicianOf(world, teamId, 'head_athletic_trainer'), physician: clinicianOf(world, teamId, 'team_physician'), consultantIds: [] });
}

/** Credits a finished case to the physician who cleared it (his demonstrated record, X1.3.1). */
function credit(records: Map<number, medical.ClinicalRecord>, physicianId: number, c: medical.MedicalCase): void {
  if (physicianId === 0 || c.clearedDay === null) return;
  const r = records.get(physicianId) ?? medical.emptyRecord(physicianId, 'team_physician');
  records.set(physicianId, medical.recordClearance(r, c.clearedDay - c.occurredDay, c.truth.totalDays, c.earlyReturn));
}

export function toughness(p: PersonRecord): number {
  return Math.min(1, Math.max(0, (p.traitBlock.facets['toughness'] ?? 50) / 100));
}

/** The weekly `health` step (D11 off-screen). */
export function healthStep(b: HealthBinding): StepHandler {
  return (ctx: StepContext) => {
    const { world } = ctx;
    const today = dayOf(world.date);
    const prev = healthOf(world);
    const history = new Map(prev.history);
    const streams: medical.StreamFor = (scope) => ctx.open(STREAM_HEALTH, scope);

    // This week's reports from the games step; the key is consumed so it never carries into another week.
    const thisWeek = world.results.filter((r) => r.seasonYear === world.date.seasonYear && r.week === world.week).length;
    stashLateInjuries(world);
    const week = (world.systemState.get(GAME_INJURIES_KEY) as WeekInjuries | undefined) ?? null;
    world.systemState.delete(GAME_INJURIES_KEY);
    const reported = week?.reportedGames ?? 0;
    // Reports that missed their own pass (late postseason games of a career's season session) open on the day after
    // the last day this step advanced, before this week's, so the catch-up below heals them over the gap.
    const late = (world.systemState.get(LATE_INJURIES_KEY) as readonly WeekInjuries[] | undefined) ?? [];
    world.systemState.delete(LATE_INJURIES_KEY);
    const lateDay = prev.lastDay === null ? today : prev.lastDay + 1;

    // Open a case for every reported injury (D11.1.1), in report order (game id, then the engine's order).
    let nextCaseId = prev.nextCaseId;
    let opened = 0, emitted = 0;
    const cases: medical.MedicalCase[] = prev.cases.filter((c) => world.people.has(c.personId) && world.status.get(c.personId) !== 'deceased');
    const reports = [...late.flatMap((r) => r.injuries.map((inj) => ({ inj, day: lateDay }))), ...(week?.injuries ?? []).map((inj) => ({ inj, day: today }))];
    for (const { inj, day } of reports) {
      const person = world.people.get(inj.personId);
      // A late report's person may have left the world over the gap; nobody is left to treat.
      if (!person) { if (day !== today) continue; throw new Error(`health: injury reported for unknown person ${inj.personId}`); }
      const c = openFrom(b, world, inj, nextCaseId++, day, person, history, streams);
      if (!c) continue;
      cases.push(c);
      opened++;
      if (c.shown.known && person.origin !== 'imported' && emitInjury(ctx, inj, c)) emitted++;
    }

    // Advance every open case one world day at a time, through the last day of this pass's week. The first
    // pass of a season catches up the days since the last one (cases heal over the offseason).
    const from = prev.lastDay === null ? today : prev.lastDay + 1;
    const through = today + loopParam('week.days') - 1;
    const records = new Map(prev.clinical ?? []);
    const staffs = new Map<number, medical.MedicalStaff>();
    const staffFor = (teamId: number): medical.MedicalStaff => { let x = staffs.get(teamId); if (!x) { x = staff(world, teamId); staffs.set(teamId, x); } return x; };
    const dayCtx: medical.DayContext = {
      staff: staffFor(0), rules: b.rules('pro'), namedInReport: new Set(), consultantAvailable: param('consultant.availableDaily') !== 0,
    };
    let open = cases.sort((a, c) => a.id - c.id);
    let recovered = 0;
    for (let d = from; d <= through; d++) {
      const next: medical.MedicalCase[] = [];
      for (const c of open) {
        const st = staffFor(c.teamId);
        const r = medical.caseDay(c, d, { ...dayCtx, staff: st, rules: b.rules(b.levelOfTeam(world, c.teamId)) }, streams);
        if (r.case.status === 'active') next.push(r.case);
        else { recovered++; remember(history, r.case, world.date.seasonYear); credit(records, st.physicianId, r.case); }
      }
      open = next;
    }
    pruneHistory(history, world, today);

    const state: HealthState = {
      cases: open, history: [...history].sort((x, y) => x[0] - y[0]), lastDay: Math.max(through, prev.lastDay ?? through), nextCaseId,
      unreportedGames: prev.unreportedGames + (thisWeek - reported), reportedGames: prev.reportedGames + reported + late.reduce((n, r) => n + r.reportedGames, 0), opened: prev.opened + opened,
      ...(records.size > 0 ? { clinical: [...records].sort((x, y) => x[0] - y[0]) } : {}),
      ...(prev.campSeason !== undefined ? { campSeason: prev.campSeason } : {}),
    };
    world.systemState.set(HEALTH_KEY, state);
    return { opened, emitted, recovered, open: open.length, unreported: thisWeek - reported };
  };
}

function openFrom(
  b: HealthBinding, world: LiveWorld, inj: GameInjury, caseId: number, today: number, person: PersonRecord,
  history: Map<number, InjuryHistory>, streams: medical.StreamFor,
): medical.MedicalCase | null {
  const { typeId, grade, recoveryDays } = diagnosisOf(b.catalogue, inj.region, inj.severitySeed);
  const ev: medical.InjuryEvent = {
    injuryId: caseId, personId: inj.personId, teamId: inj.teamId, typeId, grade, day: today, mechanism: inj.mechanism,
    ...(recoveryDays !== undefined ? { recoveryDays } : {}),
    // Playing through an injury off-screen is not modelled yet (no game-day hurt list in the world).
    fromPlayingThrough: false,
    hideable: !medical.isConcussion(typeId),
  };
  return medical.openCase(ev, {
    catalogue: b.catalogue, staff: staff(world, inj.teamId), rules: b.rules(b.levelOfTeam(world, inj.teamId)), toughness: toughness(person),
    priorConcussionDays: history.get(inj.personId)?.concussionDays ?? [], evaluationMissed: inj.evaluationMissed,
  }, streams);
}

function emitInjury(ctx: StepContext, inj: GameInjury, c: medical.MedicalCase): boolean {
  const def = ctx.world.logOptions.registry.get(PLAYER_INJURED);
  if (!def) return false;
  const tier = ctx.tierOfTeam(inj.teamId);
  if (tier > def.minTier) return false;
  ctx.emit({
    type: PLAYER_INJURED, date: ctx.world.date, competitionId: null, teamId: inj.teamId, witnesses: { kind: 'public' }, tier,
    subjects: [{ kind: 'person', id: inj.personId }], payload: { injury: c.typeId, mechanism: c.mechanism, severity: c.shown.sidelineClass ?? 'unknown' },
  });
  return true;
}

function remember(history: Map<number, InjuryHistory>, c: medical.MedicalCase, season: number): void {
  const h = history.get(c.personId) ?? { concussionDays: [], majorInjuries: 0, lastSeasonEnding: null, injuries: 0 };
  const cls = medical.severityClassOf(c.truth.totalDays);
  const major = cls === 'major' || cls === 'season_ending';
  history.set(c.personId, {
    concussionDays: medical.isConcussion(c.typeId) && (c.shown.known || c.protocol !== null) ? [...h.concussionDays, c.occurredDay] : h.concussionDays,
    majorInjuries: h.majorInjuries + (major ? 1 : 0),
    lastSeasonEnding: cls === 'season_ending' ? season : h.lastSeasonEnding,
    injuries: h.injuries + 1,
  });
}

/** Drops people no longer in the world and concussion days past the keep window (storage bound). */
function pruneHistory(history: Map<number, InjuryHistory>, world: LiveWorld, today: number): void {
  const keep = param('history.concussionKeepDays');
  for (const [id, h] of history) {
    if (!world.people.has(id)) { history.delete(id); continue; }
    const days = h.concussionDays.filter((d) => today - d <= keep);
    if (days.length !== h.concussionDays.length) history.set(id, { ...h, concussionDays: days });
  }
}
