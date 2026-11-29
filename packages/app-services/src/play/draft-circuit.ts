// The pro staff's draft circuit (gap audit 2026-11-29 item 4; F-draft-circuit-0005). In the spring the club's
// assistants travel the college pro days, run private workouts and sit in on the club's facility visits, then
// hand in grades that go to the head coach and the general manager for the board. Here the circuit runs in the
// offseason window (world week 0, before the moves step drafts): the window is laid out as days before the
// draft, each coach is in one place a day, and every look is a D6 observation of the prospect (truth read only
// here, through `scouting.observe`; what leaves the desk is estimates, bands and measured times, MA-48).
//
// Real rules and dates (facts/draft-circuit.json, all Verified):
//   F-draft-circuit-0001 a club brings at most 30 prospects to its facility (visits: interviews, no drills).
//   F-draft-circuit-0003 facility visits end 8 days before the draft.
//   F-draft-circuit-0004 pro days run from 52 to 21 days before the draft.
//   F-draft-circuit-0005 assistants work pro days and private workouts; their grades go to the head coach and GM.
//
// Decisions (DC-01 to DC-07, DECISIONS.md):
//   DC-01 one place a day per coach; a pro day takes the day, a private workout takes the day.
//   DC-02 AI assistants on the user's club fill their days with the pro days richest in their group's
//         prospects; every other pro club's staff does the same in the world (turnover circuit.ts, TO-40).
//   DC-03 local prospects (F-draft-circuit-0002, 0007): a visit by a prospect whose college stands in the club's
//         metropolitan area is uncapped and does not count against the 30. The metro area is the OMB Metropolitan
//         Statistical Area holding the stadium and the school (football-content metro-areas.json, fact 0008,
//         every site read three ways). The league itself draws metros from the 2011 Rand McNally road atlas
//         (fact 0009, 1 of 3), which is not public, so the OMB area stands in for it. "Grew up in the metro"
//         waits for world hometowns (generated people have none yet).
//   DC-04 private workouts run after the last pro day up to the eve of the draft (the NFL "at any location"
//         date was not readable).
//   DC-05 a facility visit adds no whole-player grade evidence (no drills allowed); its interview looks at
//         mental attributes and character (visit-interviews.ts, DC-08 to DC-11).
//   DC-06 every look is one workout-class item of `predraft.testingSessions` sessions at the user's median
//         evaluation skill (as the scouting desk, CY-10); the prior is the public look.
//   DC-07 the user's hand-in grade is his own (on the decimal scale); a prospect he did not grade has no grade
//         from him. The staff's board orders prospects by the mean of its graders' grades.
import { stream } from '@gm/engine-core';
import { development } from '@gm/league';
import { league as leagueRules } from '@gm/rules-data';
import { pipeline, scouting as sc } from '@gm/people';
import type { WorldDate } from '@gm/schema';
import { turnover, type loop } from '@gm/world';
import { world as worldContent } from '@gm/football-content';
import { positions } from '@gm/career';
import { staffOf } from './team-delegation.ts';
import { clubPower } from './team-roster-moves.ts';
import { interview, mentalBands, pickLines, INTERVIEW_LINES, LINES_PER_INTERVIEW, DEFAULT_LINES, type InterviewRecord } from './visit-interviews.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the draft circuit. */
export const DRAFT_CIRCUIT_KEY = 'career.draftCircuit';
const STREAM = 'career.draftCircuit';

// Pre-draft visit rules (M4.3.3), read from the pro league rules file by key.
const PRO_RULES = leagueRules.resolveLeagueRules('pro_league_2026');
/** Prospects a club may bring to its facility (rule key, F-draft-circuit-0001, Verified). */
export const FACILITY_VISITS = PRO_RULES.num('league_rules.draft.facility_visits_max');
/** The last facility visit day, in days before the draft (rule key, F-draft-circuit-0003, Verified). */
export const VISIT_DEADLINE_DAYS = PRO_RULES.num('league_rules.draft.facility_visit_last_days_before');
/** F-draft-circuit-0004 (Verified): the first and last pro day, in days before the draft. */
export const PRO_DAY_FIRST_DAYS = 52;
export const PRO_DAY_LAST_DAYS = 21;

const DEV = development.devNumbers();
const SCALE = sc.DECIMAL_SCALE;

/** Staff position group of a player's position (career catalogue groups). */
const GROUP_OF: Readonly<Record<string, positions.PositionGroup>> = {
  QB: 'QB', RB: 'RB', FB: 'RB', WR: 'WR', TE: 'TE',
  OT: 'OL', IOL: 'OL', OG: 'OL', G: 'OL', T: 'OL', C: 'OL', OL: 'OL',
  DT: 'DL', NT: 'DL', DE: 'DL', EDGE: 'DL', DL: 'DL',
  LB: 'LB', ILB: 'LB', OLB: 'LB', MLB: 'LB',
  CB: 'DB', S: 'DB', FS: 'DB', SS: 'DB', DB: 'DB',
  K: 'specialists', P: 'specialists', LS: 'specialists',
};
const OFFENSE = new Set<positions.PositionGroup>(['QB', 'RB', 'WR', 'TE', 'OL']);
const DEFENSE = new Set<positions.PositionGroup>(['DL', 'LB', 'DB']);

export interface ProDay {
  readonly id: string;
  readonly schoolTeamId: number;
  readonly schoolName: string;
  readonly daysOut: number;
  readonly prospectIds: readonly number[];
}

export type TripKind = 'pro_day' | 'workout' | 'visit';
export interface Trip {
  readonly kind: TripKind;
  readonly by: number;
  readonly daysOut: number;
  /** The pro day id, or the prospect's person id for a workout or visit. */
  readonly target: string | number;
  /** A visit by a local prospect (DC-03): uncapped, not counted against the 30. */
  readonly local?: true;
}

/** One look at one prospect: an observation of the whole player, never the truth. */
export interface Look { readonly by: number; readonly kind: TripKind; readonly daysOut: number; readonly value: number; readonly variance: number; readonly units: number }

export interface CircuitState {
  readonly version: 1;
  /** The league year of the draft the circuit is for. */
  readonly season: number;
  readonly teamId: number;
  readonly proDays: readonly ProDay[];
  readonly trips: readonly Trip[];
  /** Prospect id -> looks. */
  readonly looks: Readonly<Record<string, readonly Look[]>>;
  /** Prospect id -> measured forty (s), from the first pro day or workout that timed him. */
  readonly forty: Readonly<Record<string, number | null>>;
  /** Prospect id -> the user's handed-in grade on the decimal scale (DC-07). */
  readonly userGrades: Readonly<Record<string, number>>;
  /** Prospect id -> interviews at facility visits (M4.3.3). Absent in circuits saved before interviews. */
  readonly interviews?: Readonly<Record<string, readonly InterviewRecord[]>>;
}

export interface CircuitContext {
  readonly world: LiveWorld;
  readonly binding: turnover.TurnoverBinding;
  readonly teamId: number;
}

export function circuitState(w: LiveWorld): CircuitState | null {
  return (w.systemState.get(DRAFT_CIRCUIT_KEY) as CircuitState | undefined) ?? null;
}

function nameOfTeam(w: LiveWorld, id: number): string {
  const t = (w.teams as readonly { id: number; name?: string; city?: string }[]).find((x) => x.id === id);
  return [t?.city, t?.name].filter((x) => !!x).join(' ') || `Team ${id}`;
}

/** Whole-player value of a prospect: the truth the looks are noisy views of (world side only). */
function truthOf(w: LiveWorld, id: number): number | null {
  const pl = w.people.get(id)?.playing;
  return pl ? development.wholePlayerValue(DEV, pl, development.familyOf(pl.position)) : null;
}

/** The college whose roster holds each prospect (his pro day's school); prospects already in the pool have none. */
function schoolsOf(w: LiveWorld, pool: readonly number[]): Map<number, number> {
  const want = new Set(pool);
  const out = new Map<number, number>();
  for (const [teamId, ids] of w.rosters) {
    if (turnover.levelOfTeam(w, teamId) !== 'college') continue;
    for (const id of ids) if (want.has(id)) out.set(id, teamId);
  }
  return out;
}

/** The position groups a seat evaluates: his own group; a coordinator his side; the head coach everyone. */
function groupsOf(seat: positions.Seat): ReadonlySet<positions.PositionGroup> {
  if (seat.rung !== null && seat.rung >= 8) return new Set([...OFFENSE, ...DEFENSE, 'specialists']);
  if (seat.positionGroup !== 'none') return new Set([seat.positionGroup]);
  if (seat.side === 'offense') return OFFENSE;
  if (seat.side === 'defense') return DEFENSE;
  if (seat.side === 'special_teams') return new Set(['specialists']);
  return new Set();
}

const inScope = (w: LiveWorld, groups: ReadonlySet<positions.PositionGroup>, id: number): boolean => {
  const pos = w.people.get(id)?.playing?.position;
  const g = pos ? GROUP_OF[pos] : undefined;
  return g !== undefined && groups.has(g);
};

function look(w: LiveWorld, id: number, by: number, kind: TripKind, daysOut: number): Look | null {
  const truth = truthOf(w, id);
  if (truth === null) return null;
  const units = pipeline.p('predraft.testingSessions');
  const item = sc.observe(truth, {
    attribute: 'overall', source: 'workout', units, date: w.date, evaluator: { id: by, line: `staff:${by}` },
    skill: sc.p('skill.userTerm'), estimateMean: 0, opponent: null,
  }, sc.NO_LEAN, stream(w.seed, 'career', [STREAM, 'look', w.date.seasonYear, id, by, daysOut]));
  return { by, kind, daysOut, value: item.value, variance: item.variance, units };
}

function timeForty(w: LiveWorld, id: number, by: number, daysOut: number): number | null {
  const tests = w.people.get(id)?.playing?.tests;
  if (!tests) return null;
  const t = pipeline.measureForty(tests.fortyS, stream(w.seed, 'career', [STREAM, 'forty', w.date.seasonYear, id, by, daysOut]), false);
  return t === null ? null : Math.round(t * 100) / 100;
}

function withLooks(st: CircuitState, add: readonly (readonly [number, Look])[], forty: readonly (readonly [number, number | null])[]): CircuitState {
  const looks: Record<string, readonly Look[]> = { ...st.looks };
  for (const [id, l] of add) looks[String(id)] = [...(looks[String(id)] ?? []), l];
  const f: Record<string, number | null> = { ...st.forty };
  for (const [id, t] of forty) if (!(String(id) in f)) f[String(id)] = t;
  return { ...st, looks, forty: f };
}

/** The coming draft's pool and the seat club's staff, or null when no draft is coming at the club's level. */
function poolOf(ctx: CircuitContext): { season: number; pool: readonly number[] } | null {
  const level = turnover.levelOfTeam(ctx.world, ctx.teamId);
  if (level !== 'pro') return null;
  const pre = turnover.draftPreview(ctx.world, ctx.binding, level);
  return pre ? { season: pre.season, pool: pre.pool } : null;
}

/** Days a person is already somewhere. */
const busy = (st: CircuitState, by: number): Set<number> => new Set(st.trips.filter((t) => t.by === by).map((t) => t.daysOut));

/**
 * Opens this league year's circuit (once): the pro days of the schools that hold prospects, dated across the
 * pro day window, and the AI assistants' pro days and looks (DC-02). Returns the state, or null with no draft.
 */
export function openCircuit(ctx: CircuitContext): CircuitState | null {
  const w = ctx.world;
  const cur = circuitState(w);
  const pre = poolOf(ctx);
  if (!pre) return null;
  if (cur && cur.season === pre.season && cur.teamId === ctx.teamId) return cur;
  const schools = schoolsOf(w, pre.pool);
  const bySchool = new Map<number, number[]>();
  for (const id of [...pre.pool].sort((a, b) => a - b)) {
    const s = schools.get(id);
    if (s !== undefined) bySchool.set(s, [...(bySchool.get(s) ?? []), id]);
  }
  const proDays: ProDay[] = [...bySchool.keys()].sort((a, b) => a - b).map((schoolTeamId) => ({
    id: `pd:${schoolTeamId}`, schoolTeamId, schoolName: nameOfTeam(w, schoolTeamId),
    daysOut: turnover.proDayOf(w, pre.season, schoolTeamId), // one calendar for every club (TO-40)
    prospectIds: bySchool.get(schoolTeamId)!,
  })).sort((a, b) => b.daysOut - a.daysOut || a.schoolTeamId - b.schoolTeamId);
  let st: CircuitState = { version: 1, season: pre.season, teamId: ctx.teamId, proDays, trips: [], looks: {}, forty: {}, userGrades: {} };
  // DC-02: each AI assistant takes, day by day, the pro day with the most prospects in his groups.
  const staff = staffOf(w, ctx.teamId, 'pro');
  for (const seat of staff?.seats ?? []) {
    if (seat.holderPersonId === null || seat.holderPersonId === w.userPersonId) continue;
    const groups = groupsOf(seat);
    if (groups.size === 0) continue;
    const ranked = proDays
      .map((d) => ({ d, n: d.prospectIds.filter((id) => inScope(w, groups, id)).length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n || b.d.daysOut - a.d.daysOut || a.d.schoolTeamId - b.d.schoolTeamId);
    for (const { d } of ranked) {
      if (busy(st, seat.holderPersonId).has(d.daysOut)) continue;
      st = attend(w, st, seat.holderPersonId, groups, d);
    }
  }
  w.systemState.set(DRAFT_CIRCUIT_KEY, st);
  return st;
}

function attend(w: LiveWorld, st: CircuitState, by: number, groups: ReadonlySet<positions.PositionGroup>, d: ProDay): CircuitState {
  const ids = d.prospectIds.filter((id) => inScope(w, groups, id));
  const looks = ids.map((id) => [id, look(w, id, by, 'pro_day', d.daysOut)] as const).filter((x): x is readonly [number, Look] => x[1] !== null);
  const forty = ids.map((id) => [id, timeForty(w, id, by, d.daysOut)] as const);
  return withLooks({ ...st, trips: [...st.trips, { kind: 'pro_day', by, daysOut: d.daysOut, target: d.id }] }, looks, forty);
}

/** The user's seat on the club's staff, if he holds one. */
function userSeat(w: LiveWorld, teamId: number): positions.Seat | null {
  if (w.userPersonId === null) return null;
  return staffOf(w, teamId, 'pro')?.seats.find((s) => s.holderPersonId === w.userPersonId) ?? null;
}

export type CircuitResult = 'ok' | 'no_circuit' | 'not_on_staff' | 'unknown' | 'day_taken' | 'out_of_window' | 'visits_full' | 'not_watched' | 'bad_grade' | 'bad_lines';

function userStart(ctx: CircuitContext): { st: CircuitState; seat: positions.Seat; me: number } | CircuitResult {
  const st = openCircuit(ctx);
  if (!st) return 'no_circuit';
  const seat = userSeat(ctx.world, ctx.teamId);
  if (!seat || ctx.world.userPersonId === null) return 'not_on_staff';
  return { st, seat, me: ctx.world.userPersonId };
}

/** The user works a pro day: every prospect there in his groups is timed and seen once. */
export function attendProDay(ctx: CircuitContext, proDayId: string): CircuitResult {
  const u = userStart(ctx);
  if (typeof u === 'string') return u;
  const d = u.st.proDays.find((x) => x.id === proDayId);
  if (!d) return 'unknown';
  if (busy(u.st, u.me).has(d.daysOut)) return 'day_taken';
  ctx.world.systemState.set(DRAFT_CIRCUIT_KEY, attend(ctx.world, u.st, u.me, groupsOf(u.seat), d));
  return 'ok';
}

/** The user runs a private workout of one prospect on `daysOut` (DC-04: after the last pro day, before the draft). */
export function privateWorkout(ctx: CircuitContext, personId: number, daysOut: number): CircuitResult {
  const u = userStart(ctx);
  if (typeof u === 'string') return u;
  if (!poolOf(ctx)?.pool.includes(personId)) return 'unknown';
  if (!(daysOut >= 1 && daysOut < PRO_DAY_LAST_DAYS)) return 'out_of_window';
  if (busy(u.st, u.me).has(daysOut)) return 'day_taken';
  const l = look(ctx.world, personId, u.me, 'workout', daysOut);
  const st = withLooks({ ...u.st, trips: [...u.st.trips, { kind: 'workout', by: u.me, daysOut, target: personId }] }, l ? [[personId, l]] : [], [[personId, timeForty(ctx.world, personId, u.me, daysOut)]]);
  ctx.world.systemState.set(DRAFT_CIRCUIT_KEY, st);
  return 'ok';
}

/** Facility visits the club has used against the cap (F-draft-circuit-0001: 30 at most; local visits do not count, 0002). */
export function visitsUsed(st: CircuitState): number {
  return new Set(st.trips.filter((t) => t.kind === 'visit' && !t.local).map((t) => t.target)).size;
}

/** The metropolitan area (OMB MSA code) a team's home place stands in, or null outside any metro (DC-03, fact 0008). */
export function metroOfTeam(w: LiveWorld, teamId: number): string | null {
  const placeId = w.placeOfTeam.get(teamId);
  const place = w.places.find((p) => p.id === placeId);
  if (!place) return null;
  return worldContent.metroAreas.places[worldContent.metroPlaceKey(place.latitude, place.longitude)] ?? null;
}

/** A prospect is local to the club when his college (his pro day's school) stands in the club's metro area (DC-03). */
export function isLocalProspect(w: LiveWorld, st: CircuitState, personId: number): boolean {
  const club = metroOfTeam(w, st.teamId);
  if (club === null) return false;
  const pd = st.proDays.find((d) => d.prospectIds.includes(personId));
  return pd !== undefined && metroOfTeam(w, pd.schoolTeamId) === club;
}

/**
 * The user brings a prospect to the facility on `daysOut` (interviews and physical, no drills: DC-05) and
 * interviews him along the lines he picks (up to 3 of the 6, M4.3.3; none picked means DC-09's default).
 */
export function facilityVisit(ctx: CircuitContext, personId: number, daysOut: number, lines?: readonly string[]): CircuitResult {
  const u = userStart(ctx);
  if (typeof u === 'string') return u;
  const pool = poolOf(ctx)?.pool ?? [];
  if (!pool.includes(personId)) return 'unknown';
  const picked = pickLines(lines);
  if (!picked) return 'bad_lines';
  if (!(daysOut >= VISIT_DEADLINE_DAYS && daysOut <= PRO_DAY_FIRST_DAYS)) return 'out_of_window';
  if (busy(u.st, u.me).has(daysOut)) return 'day_taken';
  const already = u.st.trips.some((t) => t.kind === 'visit' && t.target === personId);
  const local = isLocalProspect(ctx.world, u.st, personId);
  if (!already && !local && visitsUsed(u.st) >= FACILITY_VISITS) return 'visits_full';
  const rec = interview(ctx.world, pool, personId, u.me, daysOut, picked);
  const interviews = { ...(u.st.interviews ?? {}) };
  interviews[String(personId)] = [...(interviews[String(personId)] ?? []), rec];
  ctx.world.systemState.set(DRAFT_CIRCUIT_KEY, { ...u.st, trips: [...u.st.trips, { kind: 'visit', by: u.me, daysOut, target: personId, ...(local ? { local: true as const } : {}) }], interviews });
  return 'ok';
}

/** What the club learned of a prospect at its visits: behaviour in words and mental-attribute bands (never a facet number). */
export interface VisitReport {
  readonly personId: number;
  readonly interviews: readonly { readonly daysOut: number; readonly by: number; readonly lines: readonly string[]; readonly notes: readonly string[] }[];
  readonly mental: Readonly<Record<string, { readonly mean: number; readonly variance: number; readonly low: number; readonly high: number; readonly looks: number }>>;
}

export function visitReport(ctx: CircuitContext, personId: number): VisitReport | null {
  const st = circuitState(ctx.world);
  if (!st || st.teamId !== ctx.teamId) return null;
  const recs = st.interviews?.[String(personId)] ?? [];
  if (recs.length === 0) return null;
  return {
    personId,
    interviews: recs.map((r) => ({ daysOut: r.daysOut, by: r.by, lines: r.lines, notes: r.notes })),
    mental: mentalBands(ctx.world, poolOf(ctx)?.pool ?? [], personId, recs),
  };
}

/** The user hands in (or with null withdraws) his grade of a prospect he watched, on the decimal scale. */
export function handInGrade(ctx: CircuitContext, personId: number, value: number | null): CircuitResult {
  const u = userStart(ctx);
  if (typeof u === 'string') return u;
  if (!(u.st.looks[String(personId)] ?? []).some((l) => l.by === u.me)) return 'not_watched';
  const grades = { ...u.st.userGrades };
  if (value === null) delete grades[String(personId)];
  else {
    if (!Number.isFinite(value) || value < SCALE.min || value > SCALE.max) return 'bad_grade';
    grades[String(personId)] = Math.round(value * 10) / 10;
  }
  ctx.world.systemState.set(DRAFT_CIRCUIT_KEY, { ...u.st, userGrades: grades });
  return 'ok';
}

/** Decimal scale value of an ISS estimate. */
const toScale = (iss: number): number => sc.grade(SCALE, iss).value!;

/** Public prior of a prospect (DC-06): the public look, at no-film width. */
function priorOf(w: LiveWorld, id: number, publicGrade: (id: number) => number): sc.Estimate {
  return sc.priorFor({ positionLevelMean: publicGrade(id), publicImplied: null, information: 'none', date: w.date });
}

function fold(w: LiveWorld, id: number, prior: sc.Estimate, looks: readonly Look[]): sc.Estimate {
  const born = w.people.get(id)?.birthDate.seasonYear;
  const age = born === undefined ? 0 : w.date.seasonYear - born;
  let e = prior;
  for (const l of looks) {
    const item: sc.EvidenceItem = { attribute: 'overall', value: l.value, variance: l.variance, units: l.units, date: w.date, evaluator: { id: l.by, line: `staff:${l.by}` } };
    e = sc.update(e, item, age, () => sc.p('skill.userTerm'));
  }
  return e;
}

/** A grader's grade of a prospect on the decimal scale: the user's hand-in, an AI coach's own looks. */
function gradesOf(w: LiveWorld, st: CircuitState, id: number, publicGrade: (id: number) => number): number[] {
  const looks = st.looks[String(id)] ?? [];
  const by = [...new Set(looks.map((l) => l.by))].sort((a, b) => a - b);
  const out: number[] = [];
  for (const p of by) {
    if (p === w.userPersonId) { const g = st.userGrades[String(id)]; if (g !== undefined) out.push(g); continue; }
    out.push(toScale(fold(w, id, priorOf(w, id, publicGrade), looks.filter((l) => l.by === p)).mean));
  }
  return out;
}

/** The coaching staff's board: graded prospects by the mean of their graders' grades, best first (DC-07). */
const ORDERS = new WeakMap<CircuitState, number[]>();
export function staffDraftOrder(w: LiveWorld, teamId: number): number[] {
  const st = circuitState(w);
  if (!st || st.teamId !== teamId || st.season !== w.date.seasonYear) return [];
  const hit = ORDERS.get(st);
  if (hit) return hit;
  const grades = turnover.gradeContext(w, turnover.rosteredSet(w));
  const rows: { id: number; g: number }[] = [];
  for (const k of Object.keys(st.looks)) {
    const gs = gradesOf(w, st, Number(k), (id) => grades.publicGrade(id));
    if (gs.length > 0) rows.push({ id: Number(k), g: gs.reduce((a, x) => a + x, 0) / gs.length });
  }
  const order = rows.sort((a, b) => b.g - a.g || a.id - b.id).map((r) => r.id);
  ORDERS.set(st, order);
  return order;
}

/**
 * The staff's order as the front office reads it (turnover `UserBoards.staffDraft`): it decides when the head
 * coach holds the draft (L5.2.1), else it is a voice the general manager blends at his coach voice weight.
 */
export function staffDraftVoice(w: LiveWorld, teamId: number): turnover.UserVoice | null {
  const order = staffDraftOrder(w, teamId);
  if (order.length === 0) return null;
  return { order, mode: clubPower(w, teamId).finalSay.draft === 'head_coach' ? 'decide' : 'advise' };
}

/** The club's observed grade cell for a prospect from the circuit's looks (MA-48), or null when nobody watched. */
export function circuitGradeCell(w: LiveWorld, teamId: number, personId: number, publicGrade: (id: number) => number): sc.GradeCell | null {
  const st = circuitState(w);
  const looks = st && st.teamId === teamId ? st.looks[String(personId)] ?? [] : [];
  if (looks.length === 0) return null;
  const e = fold(w, personId, priorOf(w, personId, publicGrade), looks);
  const graders = new Set(looks.map((l) => l.by)).size;
  const watched = [{ count: looks.length, what: looks.length === 1 ? 'workout' : 'workouts' }];
  const g = sc.formatGrade(SCALE, e.mean, e.variance, { grader: 'your staff', on: w.date, watched });
  return {
    state: 'graded', attribute: 'overall', text: g.text, value: g.mean.value, label: g.mean.text, confidence: g.confidence, bandText: g.bandText,
    low: g.low.text, high: g.high.text, cutLow: g.low.cut === 'low', cutHigh: g.high.cut === 'high', n: looks.length, grader: 'your staff', watched,
    source: { kind: 'evidence', units: looks.reduce((a, l) => a + l.units, 0), evaluators: graders }, as_of: w.date as WorldDate, legend: g.legend, relative: null,
  };
}

/** One pro day as the user's circuit screen shows it. */
export interface ProDayLine { readonly id: string; readonly school: string; readonly daysOut: number; readonly prospects: number; readonly mine: number; readonly attendedBy: readonly number[] }

export interface UserCircuitView {
  readonly season: number;
  readonly proDays: readonly ProDayLine[];
  /** Days the user is already somewhere. */
  readonly busyDays: readonly number[];
  readonly visitsUsed: number;
  readonly visitsMax: number;
  readonly window: { readonly proDayFirst: number; readonly proDayLast: number; readonly visitDeadline: number };
  /** Prospects the user saw: measured forty, his grade if handed in. */
  readonly seen: readonly { readonly personId: number; readonly fortyS: number | null; readonly myGrade: number | null }[];
  /** Prospects the club has brought in, with the interview notes (M4.3.3). */
  readonly visited: readonly { readonly personId: number; readonly daysOut: number; readonly notes: readonly string[] }[];
}

/** The user's circuit: the pro days (with how many of his group's prospects each holds), his days and visits. */
export function userCircuit(ctx: CircuitContext): UserCircuitView | null {
  const u = userStart(ctx);
  if (typeof u === 'string') return null;
  const w = ctx.world, groups = groupsOf(u.seat);
  const seen = Object.entries(u.st.looks).filter(([, ls]) => ls.some((l) => l.by === u.me)).map(([k]) => Number(k)).sort((a, b) => a - b);
  return {
    season: u.st.season,
    proDays: u.st.proDays.map((d) => ({
      id: d.id, school: d.schoolName, daysOut: d.daysOut, prospects: d.prospectIds.length, mine: d.prospectIds.filter((id) => inScope(w, groups, id)).length,
      attendedBy: u.st.trips.filter((t) => t.kind === 'pro_day' && t.target === d.id).map((t) => t.by).sort((a, b) => a - b),
    })),
    busyDays: [...busy(u.st, u.me)].sort((a, b) => b - a),
    visitsUsed: visitsUsed(u.st), visitsMax: FACILITY_VISITS,
    window: { proDayFirst: PRO_DAY_FIRST_DAYS, proDayLast: PRO_DAY_LAST_DAYS, visitDeadline: VISIT_DEADLINE_DAYS },
    seen: seen.map((id) => ({ personId: id, fortyS: u.st.forty[String(id)] ?? null, myGrade: u.st.userGrades[String(id)] ?? null })),
    visited: u.st.trips.filter((t) => t.kind === 'visit').map((t) => ({
      personId: Number(t.target), daysOut: t.daysOut,
      notes: (u.st.interviews?.[String(t.target)] ?? []).filter((r) => r.daysOut === t.daysOut && r.by === t.by).flatMap((r) => r.notes),
    })),
  };
}

/** One prospect on the circuit screen: what the user's club has seen of him, never a true value (MA-48). */
export interface CircuitProspectLine {
  readonly personId: number;
  readonly name: string;
  readonly position: string;
  readonly school: string | null;
  /** In the user's position groups. */
  readonly mine: boolean;
  readonly proDayDaysOut: number | null;
  readonly fortyS: number | null;
  readonly watchedByMe: boolean;
  readonly staffGrade: string | null;
  readonly myGrade: number | null;
  readonly visited: boolean;
  /** His college is in the club's metro area: his visit is uncapped (DC-03). */
  readonly local: boolean;
  readonly notes: readonly string[];
  /** Mental attributes from interviews, as grade text on the decimal scale. */
  readonly mental: readonly { readonly attribute: string; readonly text: string }[];
}

export interface CircuitScreenView extends Omit<UserCircuitView, 'seen' | 'visited'> {
  readonly prospects: readonly CircuitProspectLine[];
  /** The earliest free day for a private workout and for a facility visit (days before the draft), or null. */
  readonly nextWorkoutDay: number | null;
  readonly nextVisitDay: number | null;
  readonly lines: readonly string[];
  readonly linesPerInterview: number;
  readonly defaultLines: readonly string[];
  readonly scale: { readonly min: number; readonly max: number; readonly step: number };
}

function personName(w: LiveWorld, id: number): string {
  const p = w.people.get(id) as { name?: { first?: string; last?: string; suffix?: string | null } } | undefined;
  return [p?.name?.first, p?.name?.last, p?.name?.suffix].filter((x) => !!x).join(' ') || `#${id}`;
}

/** The circuit screen's read model: the pro days, the pool with what the club saw of each, the free days. */
export function circuitScreenView(ctx: CircuitContext): CircuitScreenView | null {
  const base = userCircuit(ctx);
  const u = userStart(ctx);
  if (!base || typeof u === 'string') return null;
  const w = ctx.world, groups = groupsOf(u.seat), pool = poolOf(ctx)?.pool ?? [];
  const grades = turnover.gradeContext(w, turnover.rosteredSet(w));
  const proDayOf = new Map<number, ProDay>();
  for (const d of u.st.proDays) for (const id of d.prospectIds) proDayOf.set(id, d);
  const busyMe = busy(u.st, u.me);
  const freeFrom = (hi: number, lo: number): number | null => { for (let d = hi; d >= lo; d--) if (!busyMe.has(d)) return d; return null; };
  const visitedIds = new Set(u.st.trips.filter((t) => t.kind === 'visit').map((t) => Number(t.target)));
  const prospects = pool.map((id): CircuitProspectLine => {
    const pd = proDayOf.get(id) ?? null;
    const looks = u.st.looks[String(id)] ?? [];
    const cell = looks.length > 0 ? circuitGradeCell(w, ctx.teamId, id, (x) => grades.publicGrade(x)) : null;
    const rep = visitReport(ctx, id);
    return {
      personId: id, name: personName(w, id), position: w.people.get(id)?.playing?.position ?? '', school: pd?.schoolName ?? null,
      mine: inScope(w, groups, id), proDayDaysOut: pd?.daysOut ?? null, fortyS: u.st.forty[String(id)] ?? null,
      watchedByMe: looks.some((l) => l.by === u.me), staffGrade: cell?.text ?? null, myGrade: u.st.userGrades[String(id)] ?? null,
      visited: visitedIds.has(id), local: isLocalProspect(w, u.st, id), notes: rep ? rep.interviews.flatMap((r) => r.notes) : [],
      mental: rep ? Object.entries(rep.mental).sort((a, b) => a[0].localeCompare(b[0])).map(([attribute, m]) => ({ attribute, text: sc.formatGrade(SCALE, m.mean, m.variance, { grader: 'your interviews', on: w.date, watched: [{ count: m.looks, what: m.looks === 1 ? 'interview' : 'interviews' }] }).text })) : [],
    };
  }).sort((a, b) => Number(b.mine) - Number(a.mine) || grades.publicGrade(b.personId) - grades.publicGrade(a.personId) || a.personId - b.personId);
  const { seen: _seen, visited: _visited, ...rest } = base;
  return {
    ...rest, prospects,
    nextWorkoutDay: freeFrom(PRO_DAY_LAST_DAYS - 1, 1),
    nextVisitDay: freeFrom(PRO_DAY_FIRST_DAYS, VISIT_DEADLINE_DAYS),
    lines: INTERVIEW_LINES, linesPerInterview: LINES_PER_INTERVIEW, defaultLines: DEFAULT_LINES,
    scale: { min: SCALE.min, max: SCALE.max, step: SCALE.step },
  };
}
