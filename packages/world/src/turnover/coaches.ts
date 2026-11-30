// Off-screen coach turnover (E2.3.4, E4.3, K7.6.1, K8.4.1, K8.4.2, X8.4), bound to the G-81 loop's `moves`
// step. Every week each AI head coach's decider updates his confidence from the games the public saw
// (K8.3.1, `stakeholders.updateConfidence`); a game that leaves it below 30 brings an emergency review
// (E4.3.1). On the first pass of a season, before the roster cycle (C4: coaching changes come before free
// agency and the draft), the main review runs, coordinators whose units fell below the competition
// and below their own last season may be let go (K7.6.1 rule 5, TO-32), coaches retire or leave (E2.3.4 rule 4), owners and
// athletic directors search for head coaches (K8.4.2), each new head coach brings former colleagues
// (E2.3.4 rule 2) and reviews the staff he inherits (X8.4.1), and every open chair is filled inside first
// or from the pool by the head coach's own search (X8.4.2, K7.6.1). Nobody reads a hidden coach value:
// candidates are seen through their public record, rung and shared seasons only.
import { DMATH, stream } from '@gm/engine-core';
import { interviews, market, positions, staff as staffSearch } from '@gm/career';
import { stakeholders } from '@gm/front-office';
import { strength } from '@gm/models';
import { possible, type EventTypeDef, type JobRecord, type PersonRecord, type WorldTier } from '@gm/schema';
import { COACH_POOL } from '../generation/placement.ts';
import { param as genParam } from '../generation/params.ts';
import { isActive } from '../loop/lifecycle.ts';
import { reactivate } from '../loop/leaving.ts';
import { param as loopParam } from '../loop/params.ts';
import { runSidePass } from '../loop/order.ts';
import type { GameResult, LiveWorld, StepContext, StepHandler } from '../loop/types.ts';
import { ageIn, levelOfTeam, seatableTeam, specOf, type Level, type TurnoverBinding } from './binding.ts';
import { LEFT_UNSIGNED } from './events.ts';
import { param } from './params.ts';
import * as pipeline from './pipeline.ts';
import { offLadderStep, type OffLadderOptions } from './off-ladder.ts';
import { permissionFor, userPermission } from './permission.ts';
import { noteExit, noteReview, noteSeason, noteSigns } from './user-security.ts';
import { bossJobOf, driftedAreas, foundingLastOverall, jobStandard, reviewAssistant, reviewingBoss, seasonAreas, UNIT_JUDGED, type StandardEntry, type WorkTotals } from './staff-review.ts';
import { userTies, userWorkedSeasons } from './user-ties.ts';

export const COACH_STATE = 'world.turnover.coaches';
export const STREAM_COACHES = 'world.turnover.coaches';
/** Interview draws: each person's stances (keyed by person only, so a person believes the same things every year). */
export const STREAM_INTERVIEWS = 'world.turnover.interviews';
/** The pool cohort entrants wait in (X11 `coach_staff_entry`), read beside the coach pool. */
export const ENTRY_POOL = 'coach_staff_entry';
const HEAD = 'pos:head_coach';
/** Phi(x) is close to logistic(1.702 x) (a standard approximation): the public win chance from a predicted margin. */
const PHI_LOGISTIC = 1.702;

/**
 * Event types this step writes, all owned by career (market, staff, positions). The world registers them.
 * Career rows are never compacted (X2.4.1 rule 4), but the career modules mark them compactable, which the
 * world registry refuses; they are registered here with `compactable: false` (fix owed in career, TO-17).
 */
export const COACH_EVENT_TYPES: readonly EventTypeDef[] = [
  ...market.MARKET_EVENT_TYPES.filter((t) => t.id === market.EVENT.fired || t.id === market.EVENT.retired),
  ...staffSearch.STAFF_EVENT_TYPES.filter((t) => t.id === staffSearch.EVENT.fired || t.id === staffSearch.EVENT.hired),
  ...positions.POSITION_EVENT_TYPES.filter((t) => t.id !== positions.EVENT.caller && t.id !== positions.EVENT.retained),
].map((t) => ({ ...t, compactable: false }));
const MIN_TIER = new Map(COACH_EVENT_TYPES.map((t) => [t.id, t.minTier]));

type Side = stakeholders.CandidateView['side'];
type Reason = market.OpeningReason | 'left_football';

interface HeadState {
  personId: number;
  conf: stakeholders.ConfidenceState;
  yearOnJob: number;
  lowStreak: number;
  situation: stakeholders.Situation;
  interim: boolean;
  keptThisSeason: boolean;
  recent: stakeholders.Result[];
  lastWinShare: number | null;
  yearsSincePost: number;
  lastExpectedWins: number | null;
  /** This season so far: regular games, wins, and the public's expected wins (sum of pregame chances). */
  games: number;
  wins: number;
  expected: number;
}

interface CareerNote {
  lastRung: number; side: Side; outSince: number | null;
  /** The team whose chair he left to open it for the user's first job (first-job.ts): that staff does not take him back this season. */
  leftTeam?: number;
}

/** What the step carries from pass to pass (`LiveWorld.systemState`). Plain data and maps. */
export interface CoachState {
  readonly heads: Map<number, HeadState>;
  readonly careers: Map<number, CareerNote>;
  /** Old states only: seasons in a row a unit was below the standard (the rule before TO-32). Not read. */
  readonly units: Map<number, { offense: number; defense: number }>;
  /** TO-32: each team's offense and defense last season, points per game against the competition mean (positive is better). Absent in older states. */
  unitDev?: Map<number, { offense: number; defense: number }>;
  /** N2.6.1 public strength terms per team after last season, and the preseason total for this one. */
  readonly terms: Map<number, strength.StrengthTerms>;
  readonly total: Map<number, number>;
  readonly fit: Map<number, { home: number; sd: number }>;
  /** The season's results array (the loop replaces it at the season point) and how many rows were read. */
  results: GameResult[] | null;
  /**
   * The season year `results` belongs to. A world revived from a plain save or another thread holds a copy of
   * the array, so the season turn is read from the year, not from array identity. Absent in older states.
   */
  resultsYear?: number;
  seen: number;
  /** Coaches who left football last offseason from a chair or the former-holders pool (retired or not wanted), for the entrant count (E2.3.4 rule 5). Entrants never hired are not counted. */
  exits: number;
  /** Chairs at rungs 0 to 2 filled from outside, or left open, last offseason (TO-15). */
  bottomDemand: number;
  /** `season|level|rung|reason` to openings (E2.3.4 acceptance 1, 2 and 4). */
  readonly openings: Map<string, number>;
  /** S4.3.2 staff reviews: each reviewed person's staff-work totals at his last review. Absent in older states. */
  workSeen?: Map<number, WorkTotals>;
  /** S4.5.1: each reviewed person's last overall and the boss who gave it (two low seasons under one boss). */
  reviewLast?: Map<number, { bossId: number; overall: number }>;
}

export function coachState(world: LiveWorld): CoachState {
  let s = world.systemState.get(COACH_STATE) as CoachState | undefined;
  if (!s) {
    s = { heads: new Map(), careers: new Map(), units: new Map(), terms: new Map(), total: new Map(), fit: new Map(), results: null, seen: 0, exits: 0, bottomDemand: 0, openings: new Map() };
    world.systemState.set(COACH_STATE, s);
  }
  return s;
}

/**
 * E2.3.4 rule 5: rung 0 to 2 entrants this season, exits plus the surplus (`market.entrantCount`), for the
 * cohort binding's `openEntryChairs`. TO-15: the cohort runs at the season point, before this offseason's
 * exits are known, so the count reads last offseason's exits or its bottom-rung demand, whichever is larger.
 */
export function coachEntrants(world: LiveWorld): number {
  const s = coachState(world);
  return market.entrantCount(Math.max(s.exits, s.bottomDemand, expectedExits(world)));
}

/** The retirements the coming offseason expects (sum of each chair holder's hazard): the count before any offseason has run. */
function expectedExits(world: LiveWorld): number {
  let sum = 0;
  const seen = new Set<number>();
  for (const j of world.jobs.values()) {
    const id = j.holderPersonId;
    if (id === null || seen.has(id)) continue;
    seen.add(id);
    const p = world.people.get(id);
    if (!p) continue;
    sum += possible(market.retireHazard({ age: ageIn(p, world.date.seasonYear + 1), yearsWithoutJob: 0, healthBurden: 0, wealthIndependence: 0, importedReal: p.origin === 'imported' }));
  }
  return Math.ceil(sum);
}

/** Openings by season, level, rung and reason, as rows. */
export function coachOpenings(world: LiveWorld): readonly { season: number; level: string; rung: number; reason: string; count: number }[] {
  return [...coachState(world).openings].map(([k, count]) => {
    const [season, level, rung, reason] = k.split('|');
    return { season: Number(season), level: level!, rung: Number(rung), reason: reason!, count };
  });
}

/** Job rows by team and by holder, kept in step with every write this step makes (the world has 10,000+ rows). */
class JobIndex {
  readonly team = new Map<number, number[]>();
  readonly held = new Map<number, Set<number>>();
  constructor(private readonly world: LiveWorld) {
    for (const j of [...world.jobs.values()].sort((a, b) => a.id - b.id)) {
      this.team.set(j.teamId, [...(this.team.get(j.teamId) ?? []), j.id]);
      if (j.holderPersonId !== null) this.add(j.holderPersonId, j.id);
    }
  }
  private add(p: number, id: number): void { let x = this.held.get(p); if (!x) { x = new Set(); this.held.set(p, x); } x.add(id); }
  set(j: JobRecord): void {
    const old = this.world.jobs.get(j.id);
    if (old?.holderPersonId != null) this.held.get(old.holderPersonId)?.delete(j.id);
    if (!this.team.has(j.teamId)) this.team.set(j.teamId, []);
    if (!old) this.team.get(j.teamId)!.push(j.id);
    this.world.jobs.set(j.id, j);
    if (j.holderPersonId !== null) this.add(j.holderPersonId, j.id);
  }
  jobsOfTeam(teamId: number): JobRecord[] { return (this.team.get(teamId) ?? []).map((id) => this.world.jobs.get(id)!).filter(Boolean); }
  heldBy(p: number): JobRecord[] { return [...(this.held.get(p) ?? [])].sort((a, b) => a - b).map((id) => this.world.jobs.get(id)!); }
}

interface Cycle {
  readonly ix: JobIndex;
  readonly ctx: StepContext;
  readonly world: LiveWorld;
  readonly b: TurnoverBinding;
  readonly st: CoachState;
  readonly season: number;
  readonly counts: Record<string, number>;
  readonly deciders: Map<string, stakeholders.DecisionMakerProfile>;
}

const bump = (c: Cycle, k: string, n = 1): void => { c.counts[k] = (c.counts[k] ?? 0) + n; };

function open(c: Cycle, teamId: number, rung: number, reason: Reason): void {
  const level = levelOfTeam(c.world, teamId);
  const k = `${c.season}|${level}|${rung}|${reason}`;
  c.st.openings.set(k, (c.st.openings.get(k) ?? 0) + 1);
  bump(c, `open_${reason}`);
}

/** Write a career event when the team's tier records it (X13.1.1: tiers differ only in what is kept). */
function record(c: Cycle, type: string, teamId: number, personId: number | null, payload: Record<string, string | number | boolean | null>, subject: { kind: 'job' | 'person'; id: number } | null): void {
  const tier = c.ctx.tierOfTeam(teamId);
  const min = MIN_TIER.get(type) ?? 3;
  if (tier > min) return;
  const def = COACH_EVENT_TYPES.find((t) => t.id === type)!;
  c.ctx.emit({
    type, date: c.world.date, teamId, actors: personId === null ? [] : [{ personId, role: 'subject' }],
    subjects: subject ? [subject] : [], payload,
    witnesses: def.witnessRule === 'team' ? { kind: 'team', teamId } : { kind: 'public' }, tier: tier as WorldTier,
  });
}

// ---------- staff charts over the world's job rows ----------

function jobsOf(c: Cycle, teamId: number): JobRecord[] {
  return c.ix.jobsOfTeam(teamId);
}

function headJob(c: Cycle, teamId: number): JobRecord | undefined {
  return jobsOf(c, teamId).find((j) => j.positionId === HEAD);
}

/** The positions module's chart rebuilt from the team's job rows (one seat per row). */
function staffOf(c: Cycle, teamId: number): positions.Staff {
  const world = c.world;
  const rows = jobsOf(c, teamId);
  const seats: positions.Seat[] = rows.map((j) => {
    const row = positions.CATALOGUE.job(j.catalogueId);
    return {
      seatId: j.id, catalogueId: j.catalogueId, positionId: j.positionId, title: row.title, rung: j.rung, side: j.side,
      positionGroup: j.positionGroup, dutyIds: j.dutyIds, recruitsOffCampus: j.recruitsOffCampus, gamedaySeat: j.gamedaySeat,
      paid: j.paid, termLimitYears: j.termLimitYears, titleOnTop: row.titleOnTop, reportsToSeatId: j.reportsToJobId,
      holderPersonId: j.holderPersonId, holderSince: j.holderSince, vacantSince: j.vacantSince, namedDeputyPersonId: j.namedDeputyPersonId, holding: j.holding,
    };
  });
  const level = levelOfTeam(world, teamId) as positions.Staff['level'];
  const defaults = positions.defaultCallers(seats);
  const callerOf = (side: positions.Side): number => rows.find((j) => j.callsPlays && (j.side === side || (j.positionId === HEAD && defaults[side] === j.id)))?.id ?? defaults[side];
  return { teamId, level, seats, callers: { offense: callerOf('offense'), defense: callerOf('defense'), special_teams: callerOf('special_teams') } };
}

function writeStaff(c: Cycle, s: positions.Staff): void {
  for (const seat of s.seats) {
    const old = c.world.jobs.get(seat.seatId);
    if (old && old.holderPersonId === seat.holderPersonId && old.holding === seat.holding && old.vacantSince === seat.vacantSince) continue;
    c.ix.set(positions.toJobRecord(s, seat));
  }
}

function holderSeats(c: Cycle): Map<number, JobRecord[]> {
  const out = new Map<number, JobRecord[]>();
  for (const [p, ids] of [...c.ix.held].sort((a, b) => a[0] - b[0])) if (ids.size > 0) out.set(p, c.ix.heldBy(p));
  return out;
}

function sideOf(j: JobRecord): Side {
  if (j.positionId === HEAD || j.side === 'whole_team') return 'head_coach';
  if (j.side === 'offense' || j.side === 'defense' || j.side === 'special_teams') return j.side;
  return 'offense';
}

/** Vacate every chair a person holds and note his last rung, for the pool. */
function vacatePerson(c: Cycle, personId: number): JobRecord[] {
  const held = c.ix.heldBy(personId).sort((a, b) => b.rung - a.rung || a.id - b.id);
  for (const j of held) c.ix.set({ ...j, holderPersonId: null, holderSince: null, vacantSince: c.world.date, holding: 'permanent', callsPlays: j.callsPlays });
  if (held.length > 0) c.st.careers.set(personId, { lastRung: held[0]!.rung, side: sideOf(held[0]!), outSince: null });
  return held;
}

function toPool(c: Cycle, personId: number): void {
  const pool = c.world.pools.get(COACH_POOL) ?? [];
  if (!pool.includes(personId)) pool.push(personId);
  c.world.pools.set(COACH_POOL, pool);
  const note = c.st.careers.get(personId) ?? { lastRung: 0, side: 'offense' as Side, outSince: null };
  c.st.careers.set(personId, { ...note, outSince: c.season });
}

function fromPools(c: Cycle, personId: number): void {
  for (const name of [COACH_POOL, ENTRY_POOL]) {
    const ids = c.world.pools.get(name);
    if (ids) c.world.pools.set(name, ids.filter((x) => x !== personId));
  }
  const note = c.st.careers.get(personId);
  if (note) c.st.careers.set(personId, { ...note, outSince: null });
}

function poolIds(c: Cycle): number[] {
  const out = new Set<number>();
  for (const name of [COACH_POOL, ENTRY_POOL]) for (const id of c.world.pools.get(name) ?? []) if (c.world.status.get(id) === 'active' && id !== c.world.userPersonId) out.add(id);
  return [...out].sort((a, b) => a - b);
}

// ---------- the public record and shared seasons (X2.3.1 views, never hidden values) ----------

interface Views {
  /** Mean win share of the teams a person served over the record seasons, or null with no record. */
  record(personId: number): number | null;
  /** Tie 0 to 100 from seasons on the same staff (stand-in for X7 edges). */
  tie(a: number, b: number): number;
  /** Former colleagues of a person, strongest tie first. */
  colleagues(personId: number): readonly number[];
  /** On last season's champion's staff (K8.4.2 rule 4). */
  fromTopStaff(personId: number): boolean;
}

function views(world: LiveWorld): Views {
  const last = world.seasons.length === 0 ? world.date.seasonYear - 1 : world.seasons[world.seasons.length - 1]!.seasonYear;
  const share = new Map<string, number>();
  for (const s of world.seasons.slice(-Math.max(param('coach.recordSeasons'), param('coach.tieSeasons')))) {
    for (const [team, r] of Object.entries(s.records)) {
      const g = r.wins + r.losses + r.ties;
      if (g > 0) share.set(`${s.seasonYear}:${team}`, (r.wins + 0.5 * r.ties) / g);
    }
  }
  const served = new Map<number, { season: number; team: number }[]>();
  const members = new Map<string, number[]>();
  for (const s of world.staffSeasons) {
    if (s.seasonYear <= last - param('coach.tieSeasons')) continue;
    const ids = [s.headCoachId, ...s.staffIds].filter((x): x is number => x !== null);
    members.set(`${s.seasonYear}:${s.teamId}`, ids);
    for (const id of ids) { const l = served.get(id); if (l) l.push({ season: s.seasonYear, team: s.teamId }); else served.set(id, [{ season: s.seasonYear, team: s.teamId }]); }
  }
  const champs = new Set<number>(world.seasons.length === 0 ? [] : Object.values(world.seasons[world.seasons.length - 1]!.champions));
  const user = world.userPersonId;
  const uTies = userTies(world, last);
  // His background staff seasons count toward his record as served seasons (handoff finding, 2026-11-29): the
  // same team-season win share anyone on that staff carries. Seasons the world logged him on a staff already count.
  if (user !== null) {
    const own = served.get(user) ?? [];
    const have = new Set(own.map((s) => `${s.season}:${s.team}`));
    for (const s of userWorkedSeasons(world, last)) if (!have.has(`${s.season}:${s.team}`)) own.push(s);
    if (own.length > 0) served.set(user, own);
  }
  const tieCache = new Map<number, Map<number, number>>();
  const colleagueCache = new Map<number, readonly number[]>();
  const tiesOf = (a: number): Map<number, number> => {
    const hit = tieCache.get(a);
    if (hit) return hit;
    const m = new Map<number, number>();
    for (const s of served.get(a) ?? []) for (const o of members.get(`${s.season}:${s.team}`) ?? []) if (o !== a) m.set(o, Math.min(100, (m.get(o) ?? 0) + param('coach.tiePerSeason')));
    // The user's own past (background facts): the stronger of that and any staff seasons since (user-ties.ts).
    if (user !== null && a === user) for (const [o, t] of uTies) m.set(o, Math.max(m.get(o) ?? 0, t));
    else if (user !== null && uTies.has(a)) m.set(user, Math.max(m.get(user) ?? 0, uTies.get(a)!));
    tieCache.set(a, m);
    return m;
  };
  return {
    record(id) {
      const xs = (served.get(id) ?? []).filter((s) => s.season > last - param('coach.recordSeasons')).map((s) => share.get(`${s.season}:${s.team}`)).filter((x): x is number => x !== undefined);
      return xs.length === 0 ? null : xs.reduce((a, x) => a + x, 0) / xs.length;
    },
    tie: (a, b) => tiesOf(a).get(b) ?? 0,
    // Read once per candidate per open seat: sorted once per person (a full world has thousands of each).
    colleagues: (a) => {
      let hit = colleagueCache.get(a);
      if (!hit) { hit = [...tiesOf(a)].sort((x, y) => y[1] - x[1] || x[0] - y[0]).map(([id]) => id); colleagueCache.set(a, hit); }
      return hit;
    },
    fromTopStaff: (id) => (served.get(id) ?? []).some((s) => s.season === last && champs.has(s.team)),
  };
}

// ---------- deciders (K8.1.1) ----------

function appointerOf(world: LiveWorld, teamId: number): number {
  const t = world.teams.find((x) => x.id === teamId)!;
  return t.ownerPersonId ?? t.athleticDirectorPersonId ?? t.presidentPersonId ?? -teamId;
}

function deciderOf(c: Cycle, teamId: number): stakeholders.DecisionMakerProfile {
  const who = appointerOf(c.world, teamId);
  const key = `${teamId}:${who}`;
  const hit = c.deciders.get(key);
  if (hit) return hit;
  const p = c.world.people.get(who);
  const f = (k: string): number => p?.traitBlock.facets[k] ?? 50;
  const dm = stakeholders.generateDecisionMaker(who, teamId, levelOfTeam(c.world, teamId), { patience: f('patience'), ego: f('ego'), candor: f('candor'), risk_tolerance: f('risk_tolerance') },
    stream(c.world.seed, `${STREAM_COACHES}.decider`, [teamId, who]));
  c.deciders.set(key, dm);
  return dm;
}

const modelOf = (c: Cycle, teamId: number): stakeholders.DeciderModel => stakeholders.deciderModel(levelOfTeam(c.world, teamId));

function quietWeek(weekId: string): stakeholders.ConfidenceWeek {
  return { weekId, games: [], quarterPoint: null, seasonEnd: null, goals: [], playerNoise: [], mediaTone: null, fanMood: null, conduct: [], violations: [], relationship: null, boosterMood: null, blameMultiplier: 1 };
}

function newHead(personId: number, kind: stakeholders.StartKind, situation: stakeholders.Situation, carry: HeadState | undefined): HeadState {
  return {
    personId, conf: stakeholders.startConfidence(personId, 'head_coach', kind), yearOnJob: 1, lowStreak: 0, situation,
    interim: kind === 'interim', keptThisSeason: false, recent: [], lastWinShare: carry?.lastWinShare ?? null,
    yearsSincePost: carry?.yearsSincePost ?? 0, lastExpectedWins: carry?.lastExpectedWins ?? null, games: 0, wins: 0, expected: 0,
  };
}

/** TO-12: no contracts or cap off-screen (TO-04), so firing costs nothing and the money brake is 1. */
function reviewInputs(h: HeadState, kind: stakeholders.ReviewKind, inSeason: stakeholders.InSeasonContext | null, expectationRising: boolean): stakeholders.ReviewInputs {
  return {
    kind, confidence: h.conf.value, yearOnJob: h.yearOnJob, lowStreak: h.lowStreak >= 2, gmHiredCoach: true,
    situation: { situation: h.situation, yearOnJob: h.yearOnJob, expectationRising, qbEstimateFalling: false },
    money: { remainingGuaranteeCents: 0, assistantsGuaranteeCents: 0, expectedToWorkAgain: true, deadMoneyOwedCents: 0, revenueShareCents: 1, boosterFundingCents: 0, forCause: false },
    announcedRetirement: false, underConductInvestigation: false, presidentForces: false, presidentVetoes: false, inSeason,
  };
}

// ---------- the public pregame chance (N2.6.1) ----------

function pPublic(c: Cycle, g: GameResult, teamId: number): number {
  const opp = g.homeTeamId === teamId ? g.awayTeamId : g.homeTeamId;
  const fit = c.st.fit.get(g.competitionId);
  if (!fit) return 0.5;
  const h = g.homeTeamId === teamId ? 1 : -1;
  const margin = (c.st.total.get(teamId) ?? 0) - (c.st.total.get(opp) ?? 0) + h * fit.home;
  return DMATH.logistic(PHI_LOGISTIC * margin / fit.sd);
}

/** Refit each competition's public strength on last season's games; next season's prior is the carried estimate. */
function refitStrength(c: Cycle, games: readonly GameResult[]): void {
  for (const comp of c.world.competitions) {
    const teamIds = comp.teamIds.filter((id) => isActive(c.world, id, c.season - 1));
    const rows = games.filter((g) => g.competitionId === comp.id);
    if (teamIds.length < 2 || rows.length === 0) continue;
    const level = comp.level as Level;
    const homePrior = c.b.rule(level, 'analytics.home_advantage_pts') ?? 0;
    try {
      const table = strength.fitStrength({
        games: rows.map((g) => ({ gameId: g.gameId, week: g.week, teamIds: [g.homeTeamId, g.awayTeamId] as const, neutralSite: false, points: [g.homePoints, g.awayPoints] as const })),
        priors: teamIds.map((id) => strength.preseasonPrior(id, c.st.terms.get(id) ?? null)), teamIds, homeAdvantagePrior: homePrior,
      }, DMATH);
      for (const t of table.teams) {
        const terms = { offense: t.offense, defense: t.defense, specialTeams: t.specialTeams };
        c.st.terms.set(t.teamId, terms);
        const prior = strength.preseasonPrior(t.teamId, terms);
        c.st.total.set(t.teamId, prior.offense + prior.defense + prior.specialTeams);
      }
      c.st.fit.set(comp.id, { home: table.homeAdvantage, sd: Math.max(1, DMATH.sqrt(2) * table.residualSd) });
    } catch (e) {
      if (!(e instanceof strength.StrengthError)) throw e;
      bump(c, 'strength_fit_failed');
    }
  }
}

// ---------- in season: weekly confidence and emergency reviews ----------

function inSeason(c: Cycle): void {
  const rows = c.world.results.slice(c.st.seen);
  c.st.seen = c.world.results.length;
  const byTeam = new Map<number, GameResult[]>();
  for (const g of rows) for (const t of [g.homeTeamId, g.awayTeamId]) { const l = byTeam.get(t); if (l) l.push(g); else byTeam.set(t, [g]); }
  const heads = [...c.st.heads.keys()].sort((a, b) => a - b);
  for (const teamId of heads) {
    const h = c.st.heads.get(teamId)!;
    // The user's chair is judged by the same procedure as every other (K8.3.1 rule 2, K6.5.2).
    if (!isActive(c.world, teamId)) continue;
    const dm = deciderOf(c, teamId), model = modelOf(c, teamId);
    const spec = specOf(c.b, c.world, teamId);
    const games = byTeam.get(teamId) ?? [];
    const readings: { reading: stakeholders.GameReading; recent: readonly stakeholders.Result[] }[] = [];
    for (const g of games) {
      const mine = g.homeTeamId === teamId;
      const margin = mine ? g.homePoints - g.awayPoints : g.awayPoints - g.homePoints;
      const result: stakeholders.Result = margin > 0 ? 'W' : margin < 0 ? 'L' : 'T';
      const p = pPublic(c, g, teamId);
      readings.push({ reading: { gameId: g.gameId, result, pPublic: p, margin, stage: g.kind === 'postseason' ? 'postseason' : 'regular', rivalry: false, starterQbOutPublicEarly: false, injuryAllowance: false, decisions: [] }, recent: [...h.recent] });
      h.recent.push(result);
      if (g.kind === 'regular') { h.games++; h.wins += result === 'W' ? 1 : result === 'T' ? 0.5 : 0; h.expected += p; }
    }
    const quarter = Math.max(1, Math.round(spec.seasonGames / 4));
    const qp = games.some((g) => g.kind === 'regular') && h.games % quarter === 0 ? { winShareSoFar: h.wins / h.games, expectedWinShare: h.expected / h.games } : null;
    // E4.2.2 monthly relationship term: the decider's L1.1.1 record of the head coach, where one is kept (OO-4).
    const monthly = c.world.week % param('coach.relationshipEveryWeeks') === 0;
    const relationship = monthly ? (c.b.relationship?.(c.world, dm.personId, h.personId) ?? null) : null;
    const week = { ...quietWeek(`${c.season}:${c.world.week}`), games: readings, quarterPoint: qp, relationship };
    h.conf = stakeholders.updateConfidence(h.conf, dm, model, week).state;
    userSigns(c, teamId, h, dm, false, false);
    if (games.length === 0 || h.games >= spec.seasonGames || games.every((g) => g.kind !== 'regular')) continue;
    if (!stakeholders.needsEmergencyReview(h.conf.value)) continue;
    const left = spec.seasonGames - h.games;
    const alive = (h.wins + left) / spec.seasonGames >= param('coach.aliveWinShare');
    const out = stakeholders.review(dm, model, reviewInputs(h, 'emergency', {
      gamesPlayed: h.games, gamesInSeason: spec.seasonGames, gamesOnJob: h.conf.gamesOnJob, interimWithHeadCoachExperience: false,
      aliveForPostseason: alive, keptAtEmergencyThisSeason: h.keptThisSeason,
    }, true), stream(c.world.seed, STREAM_COACHES, ['emergency', teamId, c.season, c.world.week]));
    if (out.outcome !== 'fire') { h.keptThisSeason = true; continue; }
    fireHead(c, teamId, true);
    nameInterim(c, teamId, h);
  }
}

/**
 * E4.4.1 signs about a head coach's seat, written for the user when it is his own seat or (E4.7.1, weakened by
 * rung) his head coach's. Teams without the user draw nothing, so their streams are untouched.
 */
function userSigns(c: Cycle, teamId: number, h: HeadState, dm: stakeholders.DecisionMakerProfile, mainReview: boolean, keptWithConditions: boolean): void {
  const u = c.world.userPersonId;
  if (u === null) return;
  const read = { confidence: h.conf.value, decider: dm, mainReview, keptWithConditions };
  if (h.personId === u) { noteSigns(c.world, teamId, h.personId, read, null); return; }
  const mine = c.ix.heldBy(u).filter((j) => j.teamId === teamId).sort((a, b) => b.rung - a.rung)[0];
  if (mine) noteSigns(c.world, teamId, h.personId, read, mine.rung);
}

function fireHead(c: Cycle, teamId: number, midSeason: boolean): void {
  const job = headJob(c, teamId);
  if (!job || job.holderPersonId === null) return;
  const id = job.holderPersonId;
  vacatePerson(c, id);
  // The user is never in the AI pool (poolIds); his firing goes on his own record.
  if (id === c.world.userPersonId) noteExit(c.world, { teamId, seatId: job.id, rung: job.rung, midSeason, role: 'head_coach' });
  else toPool(c, id);
  open(c, teamId, job.rung, 'fired');
  firedThisCycle(c).set(teamId, id);
  record(c, market.EVENT.fired, teamId, id, { seatId: job.id, forCause: false, midSeason }, { kind: 'person', id });
  bump(c, midSeason ? 'fired_in_season' : 'fired');
}

/** E4.3.3: an in-season firing names an interim, the senior assistant (highest rung, then first seat); his chairs wait for the offseason. */
function nameInterim(c: Cycle, teamId: number, prev: HeadState): void {
  const job = headJob(c, teamId)!;
  const cand = jobsOf(c, teamId).filter((j) => j.positionId !== HEAD && j.holderPersonId !== null && j.holderPersonId !== c.world.userPersonId).sort((a, b) => b.rung - a.rung || a.id - b.id)[0];
  if (!cand) { c.st.heads.delete(teamId); return; }
  const id = cand.holderPersonId!;
  for (const j of vacatePerson(c, id)) open(c, teamId, j.rung, 'promoted');
  c.ix.set({ ...c.world.jobs.get(job.id)!, holderPersonId: id, holderSince: c.world.date, vacantSince: null, holding: 'interim' });
  record(c, positions.EVENT.interim, teamId, id, { seatId: job.id, holding: 'interim', step: 0 }, { kind: 'job', id: job.id });
  const h = newHead(id, 'interim', prev.situation, prev);
  h.games = prev.games; h.wins = prev.wins; h.expected = prev.expected; h.recent = [...prev.recent];
  c.st.heads.set(teamId, h);
}

// ---------- the offseason ----------

interface SeasonLine { games: number; wins: number; post: number; postWins: number; title: boolean; pf: number; pa: number }

function seasonLines(games: readonly GameResult[]): Map<number, SeasonLine> {
  const out = new Map<number, SeasonLine>();
  const line = (id: number): SeasonLine => { let l = out.get(id); if (!l) { l = { games: 0, wins: 0, post: 0, postWins: 0, title: false, pf: 0, pa: 0 }; out.set(id, l); } return l; };
  for (const g of games) {
    for (const [id, pf, pa] of [[g.homeTeamId, g.homePoints, g.awayPoints], [g.awayTeamId, g.awayPoints, g.homePoints]] as const) {
      const l = line(id);
      const w = pf > pa ? 1 : pf === pa ? 0.5 : 0;
      if (g.kind === 'regular') { l.games++; l.wins += w; l.pf += pf; l.pa += pa; } else { l.post++; l.postWins += pf > pa ? 1 : 0; if (g.title && pf > pa) l.title = true; }
    }
  }
  return out;
}

/** E4.3.1 main review after the season, with the K8.3.1 season-end reading. Returns teams whose head chair is now open. */
function mainReviews(c: Cycle, lines: Map<number, SeasonLine>): void {
  for (const teamId of [...c.st.heads.keys()].sort((a, b) => a - b)) {
    const h = c.st.heads.get(teamId)!;
    const job = headJob(c, teamId);
    if (!isActive(c.world, teamId) || !job || job.holderPersonId !== h.personId) { c.st.heads.delete(teamId); continue; }
    const l = lines.get(teamId);
    const ws = l && l.games > 0 ? l.wins / l.games : 0.5;
    const qualified = (l?.post ?? 0) > 0;
    h.yearsSincePost = qualified ? 0 : h.yearsSincePost + 1;
    const dm = deciderOf(c, teamId), model = modelOf(c, teamId);
    h.conf = stakeholders.updateConfidence(h.conf, dm, model, {
      ...quietWeek(`${c.season - 1}:end`),
      seasonEnd: { winShare: ws, lastWinShare: h.lastWinShare, qualified, postseasonWins: l?.postWins ?? 0, title: l?.title ?? false, firstGameLossAsHigherSeed: false, yearsSincePostseason: h.yearsSincePost, legacy: false, decisionRatingVsLeague: 0 },
    }).state;
    h.lowStreak = h.conf.value < 50 ? h.lowStreak + 1 : 0;
    const rising = h.lastExpectedWins === null || h.expected >= h.lastExpectedWins;
    userSeason(c, teamId, h, l);
    h.lastWinShare = ws;
    h.lastExpectedWins = h.expected;
    h.games = 0; h.wins = 0; h.expected = 0; h.recent = []; h.keptThisSeason = false;
    if (h.interim) continue; // the interim's chair is searched below (K8.4.2), with him on the list
    const out = stakeholders.review(dm, model, reviewInputs(h, 'main', null, rising), stream(c.world.seed, STREAM_COACHES, ['main', teamId, c.season]));
    if (out.outcome === 'fire') { fireHead(c, teamId, false); c.st.heads.delete(teamId); continue; }
    userSigns(c, teamId, h, dm, true, out.outcome === 'keep_with_conditions');
    h.yearOnJob++;
  }
}

/** E5.1.2 rule 6: the season just played, against the public's expected wins, on the user's record when he held a chair on the team. */
function userSeason(c: Cycle, teamId: number, h: HeadState, l: SeasonLine | undefined): void {
  const u = c.world.userPersonId;
  if (u === null || !l || l.games === 0) return;
  const mine = c.ix.heldBy(u).filter((j) => j.teamId === teamId).sort((a, b) => b.rung - a.rung)[0];
  if (!mine) return;
  const team = c.world.teams.find((t) => t.id === teamId);
  if (!team) return;
  noteSeason(c.world, {
    season: c.season - 1, teamId, competitionId: team.competitionId, rung: mine.rung, headCoach: mine.positionId === HEAD, side: sideOf(mine),
    games: l.games, wins: l.wins, expectedWins: h.expected, postseasonWins: l.postWins, title: l.title,
  });
}

/**
 * K7.6.1 rule 5: a coordinator whose unit fell below the head coach's standard may be let go. TO-32: the standard
 * is the unit's place against the competition and against its own last season. A unit that ended below the
 * competition's mean (points scored per game for the offense, allowed for the defense) and worse than it did the
 * season before puts its coordinator out with chance `coach.unitLetGoChance`. Read from real seasons (F-assistant-review-0016):
 * every one of the 11 NFL offensive and defensive coordinators fired by head coaches who stayed after the 2024
 * and 2025 seasons had a unit that did worse than the year before, 10 of them below the league mean, and 10 of
 * the 33 units that were both were let go. The old rule (3 points under the mean two seasons running) matched 1 of the 11.
 */
function unitReviews(c: Cycle, lines: Map<number, SeasonLine>): void {
  const compMean = new Map<number, { pf: number; pa: number }>();
  for (const comp of c.world.competitions) {
    let pf = 0, pa = 0, g = 0;
    for (const id of comp.teamIds) { const l = lines.get(id); if (l) { pf += l.pf; pa += l.pa; g += l.games; } }
    if (g > 0) compMean.set(comp.id, { pf: pf / g, pa: pa / g });
  }
  const dev = (c.st.unitDev ??= new Map());
  for (const t of [...c.world.teams].sort((a, b) => a.id - b.id)) {
    const l = lines.get(t.id), m = compMean.get(t.competitionId);
    const head = headJob(c, t.id);
    if (!l || !m || l.games === 0) continue;
    // Points per game against the competition's mean, positive when better (more scored, fewer allowed).
    const now = { offense: l.pf / l.games - m.pf, defense: m.pa - l.pa / l.games };
    const before = dev.get(t.id);
    dev.set(t.id, now);
    if (!before || !head || head.holderPersonId === null || head.holderPersonId === c.world.userPersonId) continue;
    for (const side of ['offense', 'defense'] as const) {
      if (!(now[side] < 0 && now[side] < before[side])) continue;
      if (!stream(c.world.seed, STREAM_COACHES, ['unit_review', t.id, side, c.season]).chance(param('coach.unitLetGoChance'))) continue;
      const coord = jobsOf(c, t.id).find((j) => j.positionId === (side === 'offense' ? 'pos:offensive_coordinator' : 'pos:defensive_coordinator'));
      // A user coordinator answers to the head coach's standard like any other (K7.6.1 rule 5, K6.5.2).
      if (!coord || coord.holderPersonId === null || coord.holderPersonId === head.holderPersonId) continue;
      const id = coord.holderPersonId;
      for (const j of vacatePerson(c, id)) open(c, t.id, j.rung, 'released');
      if (id === c.world.userPersonId) noteExit(c.world, { teamId: t.id, seatId: coord.id, rung: coord.rung, midSeason: false, role: 'coordinator' });
      else toPool(c, id);
      record(c, staffSearch.EVENT.fired, t.id, id, { seatId: coord.id, midSeason: false, ownerDemanded: false }, { kind: 'person', id });
      bump(c, 'coordinator_fired');
      bump(c, `coordinator_fired_${levelOfTeam(c.world, t.id)}`);
    }
    specialTeamsReview(c, t.id, l, head.holderPersonId);
  }
}

/**
 * TO-33: a special teams coordinator answers to the season, not to the staff-work floor (SR-8). World games keep
 * no kicking-game score, so the head coach's call reads the team's record: after a losing season the coordinator is
 * let go with chance `coach.stcLetGoLosing`, otherwise `coach.stcLetGoOther`. Read from 319 NFL team-offseasons
 * whose head coach stayed, 2012-2025 (F-assistant-review-0018): 14 of 106 after a losing season, 12 of 213 after
 * the rest. Real firings follow the kicking game (20 of the 26 units were below the league mean in special teams
 * EPA); the record stands in for it until games keep one.
 */
function specialTeamsReview(c: Cycle, teamId: number, l: SeasonLine, headId: number): void {
  const losing = l.wins < l.games / 2;
  if (!stream(c.world.seed, STREAM_COACHES, ['st_review', teamId, c.season]).chance(param(losing ? 'coach.stcLetGoLosing' : 'coach.stcLetGoOther'))) return;
  const coord = jobsOf(c, teamId).find((j) => j.positionId === 'pos:special_teams_coordinator');
  if (!coord || coord.holderPersonId === null || coord.holderPersonId === headId) return;
  const id = coord.holderPersonId;
  for (const j of vacatePerson(c, id)) open(c, teamId, j.rung, 'released');
  if (id === c.world.userPersonId) noteExit(c.world, { teamId, seatId: coord.id, rung: coord.rung, midSeason: false, role: 'coordinator' });
  else toPool(c, id);
  record(c, staffSearch.EVENT.fired, teamId, id, { seatId: coord.id, midSeason: false, ownerDemanded: false }, { kind: 'person', id });
  bump(c, 'coordinator_fired');
  bump(c, `coordinator_fired_${levelOfTeam(c.world, teamId)}`);
  bump(c, `st_coordinator_fired_${levelOfTeam(c.world, teamId)}`);
}

function staffReviews(c: Cycle, lines: Map<number, SeasonLine>): void {
  const read = c.b.workRecord;
  if (!read) return;
  const seen = (c.st.workSeen ??= new Map());
  // SR-9: the world's first review meets staffs with a past (founding history).
  const founding = c.st.reviewLast === undefined;
  const last = (c.st.reviewLast ??= new Map());
  const u = c.world.userPersonId;
  // Pass 1: every assistant's season, so the job's standard (SR-6) reads the whole competition before anyone is judged.
  type Season = { teamId: number; jobId: number; personId: number; level: 'pro' | 'college'; losing: boolean; areas: Record<string, number> };
  const seasons: Season[] = [];
  const byLevel = new Map<string, StandardEntry[]>();
  for (const t of [...c.world.teams].sort((a, b) => a.id - b.id)) {
    if (!isActive(c.world, t.id)) continue;
    // Only staffs that worked the career's staff week have graded work (its seat's competition).
    const level = levelOfTeam(c.world, t.id) as 'pro' | 'college';
    const rows = jobsOf(c, t.id).sort((a, b) => a.id - b.id);
    const l = lines.get(t.id);
    const losing = l !== undefined && l.games > 0 && l.wins / l.games < 0.5;
    for (const row of rows) {
      const job = c.world.jobs.get(row.id)!;
      const id = job.holderPersonId;
      if (id === null || job.positionId === HEAD) continue;
      const now = read(c.world, id);
      if (!now) continue;
      const areas = seasonAreas(now, seen.get(id));
      seen.set(id, Object.fromEntries(Object.entries(now).map(([f, x]) => [f, { n: x.n, sum: x.sum }])));
      if (Object.keys(areas).length === 0) continue;
      seasons.push({ teamId: t.id, jobId: job.id, personId: id, level, losing, areas });
      (byLevel.get(level) ?? byLevel.set(level, []).get(level)!).push({ teamId: t.id, job: job.positionId, areas: driftedAreas(areas, losing) });
    }
  }
  const standards = new Map([...byLevel].map(([k, v]) => [k, jobStandard(v)] as const));
  // Pass 2: the reviews, in team and seat order; a seat vacated earlier in the pass moves the boss up (bossJobOf).
  for (const s of seasons) {
    const job = c.world.jobs.get(s.jobId)!;
    const id = s.personId;
    if (job.holderPersonId !== id) continue;
    const byId = new Map(jobsOf(c, s.teamId).map((j) => [j.id, j] as const));
    const bossJob = bossJobOf(job, byId);
    if (!bossJob || bossJob.holderPersonId === null || bossJob.holderPersonId === u) continue;
    const bossId = bossJob.holderPersonId;
    const prev = last.get(id);
    const boss = reviewingBoss(c.world, s.level, bossJob, bossId);
    let lastOverall = prev && prev.bossId === bossId ? prev.overall : null;
    // The user starts his career this season, so he has no past season under this boss.
    if (founding && !prev && id !== u) {
      const h = stream(c.world.seed, STREAM_COACHES, ['staff_review_history', id]);
      if (h.chance(param('coach.foundingSameBossShare'))) lastOverall = foundingLastOverall(standards.get(s.level)!, h);
    }
    const r0 = reviewAssistant(boss, id, s.areas, s.losing, lastOverall, stream(c.world.seed, STREAM_COACHES, ['staff_review', id, c.season]), { job: job.positionId, of: standards.get(s.level)! });
    // SR-8: an offensive or defensive coordinator answers to his unit (unitReviews); a low review only reduces his role.
    const r = r0.decision.kind === 'not_renewed' && r0.decision.reason === 'standards' && UNIT_JUDGED.has(job.positionId) ? { ...r0, decision: { kind: 'role_reduced' as const } } : r0;
    last.set(id, { bossId, overall: r.overall });
    if (id === u) noteReview(c.world, { season: c.season - 1, teamId: s.teamId, seatId: job.id, rung: job.rung, bossPersonId: bossId, areas: r.areas, overall: r.overall, decision: r.decision.kind });
    bump(c, `staff_review_${r.decision.kind}`);
    if (r.decision.kind !== 'not_renewed') continue;
    for (const j of vacatePerson(c, id)) open(c, j.teamId, j.rung, 'released');
    if (id === u) noteExit(c.world, { teamId: s.teamId, seatId: job.id, rung: job.rung, midSeason: false, role: 'assistant' });
    else toPool(c, id);
    record(c, staffSearch.EVENT.fired, s.teamId, id, { seatId: job.id, midSeason: false, ownerDemanded: false }, { kind: 'person', id });
  }
}

/** E2.3.4 rule 4: retirement by age and years without a job (TO-13: no health or wealth state off-screen yet). */
function retirements(c: Cycle): void {
  const held = holderSeats(c);
  let exits = 0, inJob = 0;
  for (const [id, seats] of held) {
    const p = c.world.people.get(id);
    if (!p || id === c.world.userPersonId || seats[0]!.positionId === 'pos:general_manager') continue;
    if (!coachRole(p)) continue;
    const h = possible(market.retireHazard({ age: ageIn(p, c.season), yearsWithoutJob: 0, healthBurden: 0, wealthIndependence: 0, importedReal: p.origin === 'imported' }));
    if (!stream(c.world.seed, STREAM_COACHES, ['retire', id, c.season]).chance(h)) continue;
    const teamId = seats[0]!.teamId;
    for (const j of vacatePerson(c, id)) open(c, j.teamId, j.rung, 'retired');
    if (c.st.heads.get(teamId)?.personId === id) c.st.heads.delete(teamId);
    record(c, market.EVENT.retired, teamId, id, { age: ageIn(p, c.season) }, { kind: 'person', id });
    c.ctx.markOutOfFootball(id);
    exits++; inJob++;
  }
  const cycles = loopParam('career.jobCyclesBeforeLeaving');
  // E2.3.4 rule 5 replaces exits from the staffs. An entrant who never held a chair leaves no chair behind, so
  // he is not an exit: counting him fed the entrant count back into itself (each wave about 1.4x the last).
  const formerHolders = new Set(c.world.pools.get(COACH_POOL) ?? []);
  for (const id of poolIds(c)) {
    const p = c.world.people.get(id)!;
    const note = c.st.careers.get(id);
    // An entrant never hired has no note (or one cleared on hiring): the first season seen waiting starts
    // the count, so X12.1.2 `jobCyclesBeforeLeaving` drains the entry pool as it drains the coach pool.
    if (note?.outSince == null) c.st.careers.set(id, { lastRung: note?.lastRung ?? 0, side: note?.side ?? 'offense', outSince: c.season });
    const out = note?.outSince ?? c.season;
    const years = c.season - out;
    const h = possible(market.retireHazard({ age: ageIn(p, c.season), yearsWithoutJob: years, healthBurden: 0, wealthIndependence: 0, importedReal: p.origin === 'imported' }));
    const retire = stream(c.world.seed, STREAM_COACHES, ['retire', id, c.season]).chance(h);
    if (!retire && years < cycles) continue;
    fromPools(c, id);
    c.ctx.markOutOfFootball(id);
    if (!retire) c.ctx.emit({ type: LEFT_UNSIGNED, date: c.world.date, subjects: [{ kind: 'person', id }], payload: { cycles: years }, witnesses: { kind: 'none' }, tier: 3 });
    bump(c, retire ? 'pool_retired' : 'pool_left');
    if (formerHolders.has(id)) exits++;
  }
  bump(c, 'retired_in_job', inJob);
  c.st.exits = exits;
}

const coachRole = (p: PersonRecord): boolean => p.roles.includes('coach') || p.roles.includes('staff');

/** Renew deals that ran out for people still in a chair (TO-12: lengths only, no pay). */
function renewals(c: Cycle): void {
  for (const id of [...holderSeats(c).keys()]) {
    const end = c.world.staffContractEndYear.get(id);
    if (end === undefined || end >= c.season) continue;
    c.world.staffContractEndYear.set(id, c.season - 1 + stream(c.world.seed, STREAM_COACHES, ['renew', id, c.season]).int(1, genParam('contract.staffMaxYears')));
  }
}

// ---------- fit-based interviews (career/interviews; Marlon 2026-11-26 14:26, 14:27) ----------
// Every hire runs referrals, an interview with no right answers and offers. The people hiring are the
// seat's boss up the reporting line (the head coach sits in on senior seats only), or the appointer and
// general manager for a head coach. They hire whoever's views fit their own. The user is never a panel
// member or applicant here: his interviews run on his screens with his own answers.

const BELIEFS = new WeakMap<Cycle, Map<number, interviews.Beliefs>>();
/** A person's coaching views, drawn once from his trait block on a stream keyed by him alone. Null for the user. */
function beliefsOf(c: Cycle, id: number): interviews.Beliefs | null {
  if (id === c.world.userPersonId) return null;
  let m = BELIEFS.get(c);
  if (!m) { m = new Map(); BELIEFS.set(c, m); }
  const hit = m.get(id);
  if (hit) return hit;
  const b = coachViews(c.world, id)!;
  m.set(id, b);
  return b;
}

/** A person's coaching views (truth, never shown): what he answers in an interview and wants when he hires. Null for the user. */
export function coachViews(world: LiveWorld, id: number): interviews.Beliefs | null {
  if (id === world.userPersonId) return null;
  return interviews.drawBeliefs(world.people.get(id)?.traitBlock ?? null, stream(world.seed, STREAM_INTERVIEWS, ['beliefs', id]));
}

/** A person's hidden craft z (truth): how well he does the graded interview work (practical.ts). Null for the user. */
export function coachCraft(world: LiveWorld, id: number): number | null {
  if (id === world.userPersonId) return null;
  return interviews.drawCraft(stream(world.seed, STREAM_INTERVIEWS, ['craft', id]));
}

const FIRED = new WeakMap<Cycle, Map<number, number>>();
/** Head coaches fired in this cycle by team: the appointer looks for the other end of what they believed (E2.3.2). */
function firedThisCycle(c: Cycle): Map<number, number> {
  let m = FIRED.get(c);
  if (!m) { m = new Map(); FIRED.set(c, m); }
  return m;
}

function openingOf(s: positions.Staff, seat: positions.Seat): interviews.Opening {
  const rung = seat.rung ?? 0;
  const side = seat.side === 'offense' || seat.side === 'defense' || seat.side === 'special_teams' ? seat.side : 'any';
  return { seatId: seat.seatId, positionId: seat.positionId, rung, group: interviews.roleGroupOf(seat.positionId, rung), side, level: s.level };
}

function panelOf(c: Cycle, s: positions.Staff, seatId: number): interviews.PanelMember[] {
  const ids = interviews.panelFor(s.seats, seatId, appointerOf(c.world, s.teamId));
  const fired = positions.seat(s, seatId).positionId === HEAD ? firedThisCycle(c).get(s.teamId) : undefined;
  const firedViews = fired === undefined ? null : beliefsOf(c, fired);
  const out: interviews.PanelMember[] = [];
  for (const id of ids) {
    const own = beliefsOf(c, id);
    if (own === null) continue;
    out.push({ personId: id, wants: firedViews === null ? own : interviews.wantsAfterFiring(own, firedViews), lead: out.length === 0 });
  }
  return out;
}

/** S6.2.1: coaches who worked with him vouch for him; the hirer listens by his own tie to each. A former player's coach (`via`) vouches first. */
function referralsOf(v: Views, id: number, leadId: number, via: number | null): interviews.Referral[] {
  const max = interviews.param('referral.maxReferees');
  const refs: number[] = via === null ? [] : [via];
  for (const r of v.colleagues(id)) {
    if (refs.length >= max) break;
    if (r !== leadId && !refs.includes(r)) refs.push(r);
  }
  return refs.map((r) => ({ refereeId: r, regard: r === via ? 1 : v.tie(r, id) / 100, tieToHirer: v.tie(r, leadId) }));
}

// ---------- searches ----------

function offerTo(c: Cycle, job: JobRecord, personId: number, prospects: number): { offer: staffSearch.Offer; view: staffSearch.CandidateView } {
  const mid = param('coach.needsMiddle');
  const needs = Object.fromEntries(staffSearch.STAFF_NEEDS.map((n) => [n, mid])) as staffSearch.NeedWeights;
  const current = currentRung(c, personId);
  return {
    offer: { seatId: job.id, rung: job.rung, titleKey: job.positionId, years: stream(c.world.seed, STREAM_COACHES, ['years', job.id, personId, c.season]).int(1, genParam('contract.staffMaxYears')), salaryCents: 0, callsPlays: job.callsPlays, promises: [] },
    view: { currentRung: current, askCents: 0, needs, trustInHeadCoach: 50, prospects },
  };
}

function currentRung(c: Cycle, personId: number): number {
  let best = -1;
  for (const j of c.ix.heldBy(personId)) if (j.rung > best) best = j.rung;
  return best >= 0 ? best : c.st.careers.get(personId)?.lastRung ?? 0;
}

function prospectsOf(c: Cycle, teamId: number): number {
  const ws = c.st.heads.get(teamId)?.lastWinShare ?? lastShare(c, teamId);
  return Math.max(-1, Math.min(1, 2 * (ws - 0.5)));
}

function lastShare(c: Cycle, teamId: number): number {
  const s = c.world.seasons[c.world.seasons.length - 1];
  const r = s?.records[teamId];
  const g = r ? r.wins + r.losses + r.ties : 0;
  return r && g > 0 ? (r.wins + 0.5 * r.ties) / g : 0.5;
}

/**
 * TO-15 and D13.3.5 rule 3a: former players who want to coach and are still waiting for a first chair
 * (pipeline.ts), with the highest rung each can start at. Built once per cycle; hires drop out of it.
 */
const FORMER = new WeakMap<Cycle, Map<number, number>>();
function formerPlayers(c: Cycle): Map<number, number> {
  let hit = FORMER.get(c);
  if (!hit) {
    hit = new Map(pipeline.waitingFormerPlayers(c.world, c.season).map((f) => [f.id, f.maxRung]));
    FORMER.set(c, hit);
  }
  for (const id of [...hit.keys()]) if (!c.world.outOfFootballSince.has(id)) hit.delete(id);
  return hit;
}

/** D13.3.5 rule 4: seasons each waiting former player spent on rosters each coach worked, read once per cycle. */
const PLAYED = new WeakMap<Cycle, Map<number, Map<number, number>>>();
function playedUnderOf(c: Cycle): Map<number, Map<number, number>> {
  let hit = PLAYED.get(c);
  if (!hit) {
    hit = pipeline.playedUnder(c.world, new Set(formerPlayers(c).keys()), c.season - 1, param('pipeline.waitSeasons') + param('coach.tieSeasons'));
    PLAYED.set(c, hit);
  }
  return hit;
}

/** Tie of a hiring head coach with a former player: the stronger of seasons as colleagues and seasons coaching him (him or his current staff). */
function formerPlayerTie(c: Cycle, headId: number, staffIds: readonly number[], playerId: number): number {
  const m = playedUnderOf(c).get(playerId);
  if (!m) return 0;
  let best = pipeline.playedUnderTie(m.get(headId) ?? 0);
  for (const s of staffIds) best = Math.max(best, pipeline.playedUnderTie(m.get(s) ?? 0) / 2);
  return best;
}

function hire(c: Cycle, teamId: number, job: JobRecord, personId: number, years: number): void {
  const p = c.world.people.get(personId);
  if (p && !coachRole(p)) {
    c.world.people.set(personId, { ...p, roles: [...p.roles, 'coach'] });
    reactivate(c.ctx, personId, 'hired');
    c.world.outOfFootballSince.delete(personId);
    bump(c, 'former_player_hired');
    bump(c, `former_${pipeline.levelPlayed(p) ?? 'none'}_player_hired`);
  }
  const fromSeats = c.ix.heldBy(personId).filter((j) => j.id !== job.id);
  for (const j of fromSeats) {
    c.ix.set({ ...j, holderPersonId: null, holderSince: null, vacantSince: c.world.date, holding: 'permanent' });
    open(c, j.teamId, j.rung, j.teamId === teamId ? 'promoted' : j.positionId === HEAD ? 'left' : 'promoted');
  }
  fromPools(c, personId);
  c.ix.set({ ...c.world.jobs.get(job.id)!, holderPersonId: personId, holderSince: c.world.date, vacantSince: null, holding: 'permanent' });
  c.world.staffContractEndYear.set(personId, c.season - 1 + years);
  c.st.careers.set(personId, { lastRung: job.rung, side: sideOf(job), outSince: null });
  record(c, staffSearch.EVENT.hired, teamId, personId, { seatId: job.id, years }, { kind: 'job', id: job.id });
}

/** The user's bid for a head chair he was shortlisted for: what he said and his graded work. */
interface HeadBid { readonly user: number; readonly answers: interviews.Answers; readonly practical: Readonly<Record<string, number>>; readonly staffPlan: readonly number[] }

/** The chairs a new head coach brings colleagues to (E2.3.4 rule 2), highest first, as `newStaff` reads them. */
function followChairs(s: positions.Staff): positions.Seat[] {
  return s.seats.filter((x) => x.rung !== null && x.rung >= param('coach.followMinRung') && x.positionId !== HEAD && !x.titleOnTop).sort((a, b) => (b.rung ?? 0) - (a.rung ?? 0) || a.seatId - b.seatId);
}

/** An AI candidate's staff plan: the colleagues `newStaff` would offer chairs to if he were hired. */
function aiStaffPlan(c: Cycle, s: positions.Staff, v: Views, headId: number): number[] {
  const used = new Set<number>([headId]);
  const out: number[] = [];
  const colleagues = v.colleagues(headId).filter((id) => c.world.status.get(id) === 'active' && id !== c.world.userPersonId && c.world.people.get(id) && coachRole(c.world.people.get(id)!));
  for (const chair of followChairs(s)) {
    const who = colleagues.find((id) => !used.has(id) && currentRung(c, id) >= (chair.rung ?? 0) - param('coach.stepsBelow') && !isHeadAnywhere(c, id) && !onStaff(s, id));
    if (who === undefined) continue;
    used.add(who);
    out.push(who);
  }
  return out;
}

/**
 * E2.4.3 staff segment, 0 to 1: of the coaches a candidate names, in chair order, the share who would truly
 * come, less the bluff penalty for each who would not (career market.headInterview). A name with no shared
 * staff season, a head coach elsewhere, or one who would not follow (X8.4.1 follow chance, on the same keyed
 * draw `newStaff` uses for that chair) is found out. Naming nobody scores 0.
 */
function staffPlanScore(c: Cycle, teamId: number, s: positions.Staff, v: Views, candidate: number, named: readonly number[]): number {
  const chairs = followChairs(s);
  const staffNamed = named.map((id, i) => {
    const chair = chairs[i];
    const wouldCome = chair !== undefined && v.tie(candidate, id) > 0 && c.world.status.get(id) === 'active' && !isHeadAnywhere(c, id)
      && positions.decideFollow(id, currentRung(c, id), chair.rung, stream(c.world.seed, STREAM_COACHES, ['follow', teamId, chair.seatId, id, c.season]));
    return { personId: id, wouldCome };
  });
  const r = market.headInterview(
    { rosterPriorities: [], staffNamed, systemKey: '', board: [], situations: [], cultureChoice: '' },
    { ownRosterPriorities: [], wantedSystems: [], cultureValues: {}, segments: ['staff'] },
  );
  return r.total / 100;
}

/** The interview total with the staff segment as one of E2.4.3's equal segments (the other five are the work and fit blend). */
function withStaffSegment(blend: number, staff: number): number {
  const n = param('coach.headSegments');
  return ((n - 1) * blend + staff) / n;
}

interface HeadField {
  readonly job: JobRecord;
  readonly interim: number | null;
  readonly prefs: stakeholders.SearchPreferences;
  readonly cands: stakeholders.CandidateView[];
}

/** K8.4.2 long list for one head chair: open-market coaches at the head rung floor below the chair, the team's own staff, the interim; the user only when he applied. */
function headField(c: Cycle, teamId: number, v: Views, user: number | null): HeadField {
  const job = headJob(c, teamId)!;
  const interim = job.holding === 'interim' ? job.holderPersonId : null;
  const held = holderSeats(c);
  const pool = new Set<number>(poolIds(c));
  for (const [id, seats] of held) {
    if (id === c.world.userPersonId) continue;
    const top = seats.reduce((a, s) => (s.rung > a.rung ? s : a));
    if (top.rung >= param('coach.headMinRung') && top.rung < job.rung) pool.add(id);
    if (top.teamId === teamId && top.positionId !== HEAD) pool.add(id);
  }
  if (interim !== null) pool.add(interim);
  if (user !== null) pool.add(user);
  const prefs: stakeholders.SearchPreferences = {
    labelWeights: {}, minRung: param('coach.headMinRung'), sides: ['head_coach', 'offense', 'defense', 'special_teams'], minPublicRecord: -1, firedCoachFaults: [], opposites: {},
  };
  const cands: stakeholders.CandidateView[] = [...pool].sort((a, b) => a - b).map((id) => {
    const seats = held.get(id) ?? [];
    const top = seats.length > 0 ? seats.reduce((a, s) => (s.rung > a.rung ? s : a)) : null;
    const rung = id === interim ? (c.st.careers.get(id)?.lastRung ?? job.rung) : top?.rung ?? c.st.careers.get(id)?.lastRung ?? 0;
    const r = v.record(id);
    return {
      personId: id, rung, side: top ? sideOf(top) : c.st.careers.get(id)?.side ?? 'offense', labels: [],
      publicRecord: r === null ? 0 : 2 * (r - 0.5), firstHand: top?.teamId === teamId ? 0 : null, references: [], interview: null,
      fromTopStaff: v.fromTopStaff(id), underContractElsewhere: false,
    };
  });
  return { job, interim, prefs, cands };
}

/** Whether the appointer's interview list (K8.4.2) takes the user in, and the room he would sit: opening, panel, questions. */
function headShortlist(c: Cycle, teamId: number, v: Views, user: number): { listed: boolean; opening: interviews.Opening; panel: interviews.PanelMember[] } {
  const f = headField(c, teamId, v, user);
  const staff = staffOf(c, teamId);
  return { listed: stakeholders.interviewList(f.prefs, f.cands).includes(user), opening: openingOf(staff, positions.seat(staff, f.job.id)), panel: panelOf(c, staff, f.job.id) };
}

function expShareOf(c: Cycle, teamId: number): number {
  return c.st.total.has(teamId) ? DMATH.logistic(PHI_LOGISTIC * (c.st.total.get(teamId) ?? 0) / Math.max(1, c.st.fit.get(c.world.teams.find((x) => x.id === teamId)!.competitionId)?.sd ?? 10)) : 0.5;
}

/**
 * K8.4.2: the owner (or athletic director) fills an open or interim head chair. Teams whose chairs a hire
 * empties are returned. With a bid the user sits in the room on his own answers and graded work; when the
 * offer goes to him the search stops there with no hire (he answers on his screen).
 */
function headSearch(c: Cycle, teamId: number, v: Views, bid?: HeadBid): { emptied: number[]; offeredUser: boolean } {
  const { job, interim, prefs, cands } = headField(c, teamId, v, bid?.user ?? null);
  const prospects = prospectsOf(c, teamId);
  const s = stream(c.world.seed, STREAM_COACHES, ['head_search', teamId, c.season]);
  // K8.4.2 interview list, then the fit-based interview: the appointer (and GM) score each answer by their own views.
  const staff = staffOf(c, teamId);
  const panel = panelOf(c, staff, job.id);
  const opening = openingOf(staff, positions.seat(staff, job.id));
  const qs = interviews.slate(opening, panel);
  const listed = new Set(stakeholders.interviewList(prefs, cands));
  if (interim !== null) listed.add(interim);
  // He was shortlisted when he applied: he stays in the room even if the field has changed since.
  if (bid) listed.add(bid.user);
  const reads = new Map<number, number>();
  const wp = interviews.param('hire.practicalWeight'); const wf = interviews.param('hire.fitWeight');
  const interviewed = cands.filter((x) => listed.has(x.personId)).map((x) => {
    if (bid && x.personId === bid.user) {
      // His graded work from the job's own tools (missing work scores 0, no draw) and his answers judged on fit only.
      const work = interviews.practicalScore(opening.group, bid.practical, null, s).score;
      const fit = interviews.fitScaled(interviews.scoreInterview(qs, bid.answers, panel).fit);
      return { ...x, interview: withStaffSegment((wp * work + wf * fit) / (wp + wf), staffPlanScore(c, teamId, staff, v, x.personId, bid.staffPlan)) };
    }
    const b = beliefsOf(c, x.personId);
    if (b === null) return x;
    reads.set(x.personId, interviews.candidateRead(opening, panel, b));
    // Graded work (board work, game management) and fit with the panel's views, blended by the hire weights.
    const work = interviews.practicalScore(opening.group, undefined, coachCraft(c.world, x.personId), s).score;
    const fit = interviews.fitScaled(interviews.scoreInterview(qs, interviews.answerAll(qs, b), panel).fit);
    return { ...x, interview: withStaffSegment((wp * work + wf * fit) / (wp + wf), staffPlanScore(c, teamId, staff, v, x.personId, aiStaffPlan(c, staff, v, x.personId))) };
  });
  bump(c, 'head_interviews', interviewed.length);
  let years = 1;
  let offeredUser = false;
  const out = stakeholders.runSearch(prefs, interviewed, (id) => {
    if (bid && id === bid.user) { offeredUser = true; return true; }
    if (id === interim) { years = s.int(1, genParam('contract.staffMaxYears')); return true; }
    const o = offerTo(c, job, id, prospects);
    years = o.offer.years;
    return s.chance(possible(interviews.acceptWithFit(staffSearch.acceptChance(o.offer, o.view), reads.get(id) ?? interviews.param('accept.fitNeutral'))));
  });
  if (offeredUser) { bump(c, 'user_head_offered'); return { emptied: [], offeredUser: true }; }
  let chosen = out.hired;
  if (chosen === null) {
    // Nobody took it: keep the interim, else the senior assistant, else whoever ranks first (K7.6.1 edge case).
    chosen = interim ?? jobsOf(c, teamId).filter((j) => j.positionId !== HEAD && j.holderPersonId !== null && j.holderPersonId !== c.world.userPersonId).sort((a, b) => b.rung - a.rung || a.id - b.id)[0]?.holderPersonId
      ?? stakeholders.rankCandidates(prefs, cands.filter((x) => x.personId !== bid?.user))[0]?.personId ?? poolIds(c)[0] ?? null;
    if (chosen === null) { bump(c, 'head_unfilled'); return { emptied: [], offeredUser: false }; }
    years = s.int(1, genParam('contract.staffMaxYears'));
  }
  const emptied = c.ix.heldBy(chosen).filter((j) => j.id !== job.id && j.teamId !== teamId && j.positionId === HEAD).map((j) => j.teamId);
  const prior = c.st.heads.get(teamId);
  if (interim !== null && chosen !== interim) {
    c.ix.set({ ...c.world.jobs.get(job.id)!, holderPersonId: null, holderSince: null, vacantSince: c.world.date, holding: 'permanent' });
    toPool(c, interim);
  }
  hire(c, teamId, job, chosen, years);
  for (const t of emptied) c.st.heads.delete(t);
  c.st.heads.set(teamId, newHead(chosen, chosen === interim ? 'interim_promoted' : 'hired', stakeholders.situationAtHiring(expShareOf(c, teamId), false, false, false), prior));
  bump(c, chosen === interim ? 'interim_kept' : 'head_hired');
  newStaff(c, teamId, chosen, v);
  return { emptied, offeredUser: false };
}

/** E2.3.4 rule 2 and X8.4.1: the new head coach offers chairs to former colleagues, then reviews the staff he inherits. */
function newStaff(c: Cycle, teamId: number, headId: number, v: Views): void {
  const s0 = staffOf(c, teamId);
  const used = new Set<number>([headId]);
  const bring: { seatId: number; personId: number; accepted: boolean }[] = [];
  const colleagues = v.colleagues(headId).filter((id) => c.world.status.get(id) === 'active' && id !== c.world.userPersonId && c.world.people.get(id) && coachRole(c.world.people.get(id)!));
  const chairs = followChairs(s0);
  const followers = new Map<number, number>();
  for (const chair of chairs) {
    const who = colleagues.find((id) => !used.has(id) && currentRung(c, id) >= (chair.rung ?? 0) - param('coach.stepsBelow') && !isHeadAnywhere(c, id) && !onStaff(s0, id));
    if (who === undefined) continue;
    used.add(who);
    const accepted = positions.decideFollow(who, currentRung(c, who), chair.rung, stream(c.world.seed, STREAM_COACHES, ['follow', teamId, chair.seatId, who, c.season]));
    bring.push({ seatId: chair.seatId, personId: who, accepted });
    if (accepted) followers.set(who, chair.seatId);
  }
  // Followers leave their old chairs (and pools) before the review fills the new ones.
  for (const [who] of followers) {
    for (const j of c.ix.heldBy(who)) {
      c.ix.set({ ...j, holderPersonId: null, holderSince: null, vacantSince: c.world.date, holding: 'permanent' });
      open(c, j.teamId, j.rung, 'followed_boss');
    }
    fromPools(c, who);
  }
  const s1 = staffOf(c, teamId);
  const res = positions.firingCascade({
    staff: s1, newHeadCoachId: headId, reviewStart: c.world.date, bring,
    view: () => ({ strongPositiveEdge: false, negativeEdge: false, unitTopQuarter: false, sameSchemeFamily: false, requiredByAppointer: false }),
    stream: (scope) => stream(c.world.seed, `${STREAM_COACHES}.cascade`, [...scope, c.season]),
    addDays: (d, days) => ({ seasonYear: d.seasonYear, dayIndex: d.dayIndex + days }),
    meta: { date: c.world.date, competitionId: null, tier: c.ctx.tierOfTeam(teamId), source: c.ctx.source },
  });
  writeStaff(c, res.staff);
  for (const d of res.decisions) {
    if (d.outcome === 'released' && d.incumbentId !== null && !onStaff(res.staff, d.incumbentId)) {
      c.st.careers.set(d.incumbentId, { lastRung: s1.seats.find((x) => x.seatId === d.seatId)?.rung ?? 0, side: 'offense', outSince: null });
      toPool(c, d.incumbentId);
      open(c, teamId, s1.seats.find((x) => x.seatId === d.seatId)?.rung ?? 0, 'released');
      record(c, positions.EVENT.released, teamId, d.incumbentId, { seatId: d.seatId }, { kind: 'job', id: d.seatId });
      bump(c, 'staff_released');
    }
    if (d.outcome === 'brought' && d.holderId !== null) {
      const job = c.world.jobs.get(d.seatId)!;
      c.world.staffContractEndYear.set(d.holderId, c.season - 1 + stream(c.world.seed, STREAM_COACHES, ['years', d.seatId, d.holderId, c.season]).int(1, genParam('contract.staffMaxYears')));
      c.st.careers.set(d.holderId, { lastRung: job.rung, side: sideOf(job), outSince: null });
      record(c, positions.EVENT.followed, teamId, d.holderId, { fromTeamId: teamId, rung: job.rung }, { kind: 'person', id: d.holderId });
      bump(c, 'followed');
    }
  }
}

interface SeatPool {
  readonly job: JobRecord;
  readonly opening: interviews.Opening;
  readonly panel: interviews.PanelMember[];
  /** The shortlist, with each AI candidate's views and craft filled in. */
  readonly listed: interviews.Applicant[];
  readonly inside: number[];
  readonly routes: Map<number, pipeline.Route>;
  readonly vias: Map<number, number | null>;
}

/** Who is considered for one open chair: inside first, the pool, and waiting former players a staff coach knows; then referrals and the shortlist. Null when nobody is. */
function seatPool(c: Cycle, s: positions.Staff, seatId: number, headId: number, staffIdsOf: readonly number[], taken: ReadonlySet<number>, v: Views,
  routes: Map<number, pipeline.Route> = new Map(), vias: Map<number, number | null> = new Map()): SeatPool | null {
  const seat = positions.seat(s, seatId);
  const rung = seat.rung ?? 0;
  const job = c.world.jobs.get(seatId)!;
  const inside = s.seats.filter((x) => x.holderPersonId !== null && x.holderPersonId !== headId && x.holderPersonId !== c.world.userPersonId && x.seatId !== seatId && (x.rung ?? 0) < rung && (x.rung ?? 0) >= rung - param('coach.stepsBelow')).map((x) => x.holderPersonId!);
  // D13.3.5 rule 4 and S6: a waiting former player reaches this opening only through a coach who
  // coached him (on this staff, or tied to this head coach) or, rarely, a cold application.
  const former = formerPlayers(c);
  const hiringIds = new Set<number>([headId, ...staffIdsOf]);
  const fresh: number[] = [];
  for (const [id, max] of former) {
    if (rung > max || taken.has(id)) continue;
    const r = pipeline.routeTo(c.world, seatId, c.season, id, playedUnderOf(c).get(id), hiringIds, headId, v.tie);
    if (r === null) continue;
    routes.set(id, r.route);
    vias.set(id, r.via);
    fresh.push(id);
  }
  // A coach who left this staff's chair to open it for the user's first job moved on: he is not its candidate this season.
  const leftHere = (id: number): boolean => { const n = c.st.careers.get(id); return n?.leftTeam === job.teamId && n.outSince === c.season; };
  const outside = [...poolIds(c).filter((id) => (rung <= 2 || (c.st.careers.get(id)?.lastRung ?? 0) >= rung - param('coach.stepsBelow')) && !leftHere(id)), ...fresh].filter((id) => !taken.has(id));
  const ids = [...new Set([...inside, ...outside])].sort((a, b) => a - b);
  if (ids.length === 0) return null;
  // Referrals, shortlist, interview with the seat's own panel, offers (career/interviews).
  const panel = panelOf(c, s, seatId);
  const leadId = panel[0]?.personId ?? headId;
  const pool: interviews.Applicant[] = ids.map((id) => ({
    personId: id, beliefs: null, record: v.record(id) ?? 0.5,
    tie: Math.max(v.tie(leadId, id), inside.includes(id) ? param('coach.tiePerSeason') : 0, routes.has(id) ? formerPlayerTie(c, headId, staffIdsOf, id) : 0),
    referrals: referralsOf(v, id, leadId, vias.get(id) ?? null),
  }));
  const opening = openingOf(s, seat);
  const listed = interviews.shortlist(opening, pool).map((a) => ({ ...a, beliefs: beliefsOf(c, a.personId), craft: coachCraft(c.world, a.personId) }));
  return { job, opening, panel, listed: [...listed], inside, routes, vias };
}

const onStaff = (s: positions.Staff, id: number): boolean => s.seats.some((x) => x.holderPersonId === id);
const isHeadAnywhere = (c: Cycle, id: number): boolean => c.ix.heldBy(id).some((j) => j.positionId === HEAD);

/** Chairs held this offseason for the user's applications (userJobsPass fills them later). */
const HELD = new WeakMap<Cycle, ReadonlySet<number>>();

/** X8.4.2 and K7.6.1: fill each open chair, inside first or from the pool, by the head coach's own ranking. */
function fillStaff(c: Cycle, teamId: number, v: Views, only?: ReadonlySet<number>, delegatedByUser = false): void {
  const head = headJob(c, teamId);
  const headId = head?.holderPersonId ?? null;
  // The user's own chairs are his to fill (userStaffPass); `only` names the ones he handed to the lead below him.
  if (headId === null || (headId === c.world.userPersonId && only === undefined)) return;
  const prospects = prospectsOf(c, teamId);
  let staff = staffOf(c, teamId);
  const held0 = only === undefined ? HELD.get(c) : undefined;
  // Chairs whose panel he leads wait for his pick on every fill (offseason, in-season, cascades), except the
  // ones he has just left to the head coach (userStaffPass passes delegatedByUser for those).
  const led = delegatedByUser ? null : userLedHold(c, teamId, staff);
  const held = led === null || led.size === 0 ? held0 : new Set([...(held0 ?? []), ...led]);
  const openSeats = staff.seats.filter((x) => x.holderPersonId === null && x.positionId !== HEAD && (only === undefined || only.has(x.seatId)) && !held?.has(x.seatId)).sort((a, b) => (b.rung ?? 0) - (a.rung ?? 0) || a.seatId - b.seatId);
  const taken = new Set<number>();
  const staffIdsOf = staff.seats.filter((x) => x.holderPersonId !== null && x.holderPersonId !== headId).map((x) => x.holderPersonId!);
  for (const seat0 of openSeats) {
    const external = new Map<number, number>();
    const routes = new Map<number, pipeline.Route>();
    const vias = new Map<number, number | null>();
    const decide = (s: positions.Staff, seatId: number): positions.VacancyDecision => {
      if ((only !== undefined && !only.has(seatId)) || held?.has(seatId)) return { kind: 'post' };
      const sp = seatPool(c, s, seatId, headId, staffIdsOf, taken, v, routes, vias);
      if (sp === null) return { kind: 'post' };
      const { opening, panel, listed, inside, job } = sp;
      const sr = stream(c.world.seed, STREAM_COACHES, ['staff_search', seatId, c.season]);
      const res = interviews.runSearch({
        opening, panel, pool: listed, stream: sr,
        offer: (id, read) => { const o = offerTo(c, job, id, prospects); return sr.chance(possible(interviews.acceptWithFit(staffSearch.acceptChance(o.offer, o.view), read))); },
      });
      bump(c, 'staff_interviews', res.interviewed.length);
      // Craft and fit of the hire against the mean of those interviewed, in thousandths (read by the turnover test).
      const crafts = listed.map((x) => x.craft ?? 0);
      if (res.hired !== null && crafts.length > 1) {
        bump(c, 'interview_searches');
        const fits = res.interviewed.map((x) => x.result.fit);
        bump(c, 'interview_fit_edge_milli', Math.round(1000 * ((res.interviewed.find((x) => x.personId === res.hired)?.result.fit ?? 0) - fits.reduce((x, y) => x + y, 0) / fits.length)));
        bump(c, 'interview_craft_edge_milli', Math.round(1000 * ((coachCraft(c.world, res.hired) ?? 0) - crafts.reduce((x, y) => x + y, 0) / crafts.length)));
      }
      const best = [...res.interviewed].sort((a, b) => b.score - a.score || a.personId - b.personId)[0]?.personId ?? null;
      const who = res.hired ?? best;
      if (who === null) return { kind: 'post' };
      if (res.hired === null) bump(c, 'filled_from_who_is_left');
      if (inside.includes(who)) return { kind: 'promote', personId: who };
      external.set(seatId, who);
      taken.add(who);
      const route = routes.get(who);
      if (route) bump(c, `former_player_hired_${route}`);
      return { kind: 'post' };
    };
    if (positions.seat(staff, seat0.seatId).holderPersonId !== null) continue;
    const r = positions.fillVacancy(staff, seat0.seatId, c.world.date, decide, { date: c.world.date, competitionId: null, tier: c.ctx.tierOfTeam(teamId), source: c.ctx.source });
    staff = r.staff;
    for (const e of r.events) if (e.type === positions.EVENT.promoted) { bump(c, 'promoted_within'); const a = e.actors[0]; if (a) record(c, positions.EVENT.promoted, teamId, a.personId, e.payload as Record<string, number | null>, e.subjects[0] ? { kind: 'job', id: e.subjects[0].id } : null); }
    writeStaff(c, staff);
    for (const seatId of r.posted) {
      const who = external.get(seatId);
      const job = c.world.jobs.get(seatId)!;
      if (job.rung <= 2) c.st.bottomDemand++;
      if (who === undefined) { bump(c, 'staff_unfilled'); continue; }
      hire(c, teamId, job, who, offerTo(c, job, who, prospects).offer.years);
      bump(c, 'staff_hired');
    }
    staff = staffOf(c, teamId);
  }
  for (const s of staff.seats) if (s.holderPersonId !== null && !c.world.staffContractEndYear.has(s.holderPersonId)) {
    c.world.staffContractEndYear.set(s.holderPersonId, c.season - 1 + stream(c.world.seed, STREAM_COACHES, ['years', s.seatId, s.holderPersonId, c.season]).int(1, genParam('contract.staffMaxYears')));
  }
}

// ---------- the user's own staff (Marlon 2026-11-26 14:27: every staff hire runs referrals, interviews, offers) ----------
// The world stages each open chair on his staff: the same referrals, shortlist and interviews an AI head
// coach's search runs, with no offer made. He reads what each candidate said and how his work graded on
// his hiring screen, then offers one or hands the chair to the lead below him. Offers and hand-offs are
// commands (`actOnStaffSeat`) kept in system state, applied on the next pass of the step, so the same
// seed and the same acts give the same world (P5 save conformance).

/** `LiveWorld.systemState` key of the user's staff searches. */
export const USER_STAFF_KEY = 'world.turnover.userStaff';
const STREAM_USER_STAFF = 'world.turnover.userStaff';

/** What he decided for one chair: offer it to one interviewed candidate, or let the lead below him run it. */
export type StaffAct = { readonly kind: 'offer'; readonly personId: number } | { readonly kind: 'delegate' };

export interface StaffSearchSeat {
  readonly seatId: number;
  readonly teamId: number;
  /** League year the search was staged. */
  readonly season: number;
  /** The opening as the search saw it (role group, side, level). */
  readonly opening: interviews.Opening;
  /** The search as run, with nobody offered yet: shortlist, slate and each candidate's answers and graded work. */
  readonly outcome: interviews.SearchOutcome;
  /** Who vouched for each interviewed candidate (S6.2.1), with the referee's tie to whoever leads the search. */
  readonly referrals: readonly { readonly personId: number; readonly referrals: readonly interviews.Referral[] }[];
  /** The lead below him who runs the chair if he hands it off; null when the chair reports to him (he must sit). */
  readonly delegateTo: number | null;
  /** His act waiting for the next pass, or null. */
  readonly pending: StaffAct | null;
  /**
   * 'panel' when he is a coordinator leading the panel for a chair below him on an AI head coach's staff:
   * an offer is his recommendation, which the head coach acts on; a hand-off leaves the chair to the head
   * coach. Absent means his own staff as head coach.
   */
  readonly role?: 'panel';
  /** Passes a panel chair has waited for his word since it was staged; it waits USER_PANEL_PASSES. */
  readonly waited?: number;
  readonly offered: readonly number[];
  readonly declined: readonly number[];
  readonly status: 'open' | 'delegated' | 'filled';
  readonly hired: number | null;
}

export interface UserStaffState { readonly seats: readonly StaffSearchSeat[] }

export function userStaffOf(world: LiveWorld): UserStaffState {
  return (world.systemState.get(USER_STAFF_KEY) as UserStaffState | undefined) ?? { seats: [] };
}

function writeUserStaff(world: LiveWorld, seats: readonly StaffSearchSeat[]): void {
  world.systemState.set(USER_STAFF_KEY, { seats: [...seats].sort((a, b) => a.seatId - b.seatId) });
}

export type StaffActResult = { readonly ok: true } | { readonly ok: false; readonly key: string };

/** Record his act on one staged chair; it takes effect on the next pass. Refused acts change nothing. */
export function actOnStaffSeat(world: LiveWorld, seatId: number, act: StaffAct): StaffActResult {
  const st = userStaffOf(world);
  const row = st.seats.find((x) => x.seatId === seatId);
  if (!row) return { ok: false, key: 'hiring.no_search' };
  if (row.status !== 'open' || row.pending !== null) return { ok: false, key: 'hiring.closed' };
  if (act.kind === 'delegate') {
    if (row.delegateTo === null) return { ok: false, key: 'hiring.cannot_delegate' };
  } else {
    if (!row.outcome.interviewed.some((i) => i.personId === act.personId)) return { ok: false, key: 'hiring.unknown_candidate' };
    if (row.offered.includes(act.personId)) return { ok: false, key: 'hiring.already_offered' };
  }
  writeUserStaff(world, st.seats.map((x) => (x.seatId === seatId ? { ...x, pending: act } : x)));
  return { ok: true };
}

/** The team whose head chair the user holds, or null. */
function userHeadTeam(c: Cycle): number | null {
  const u = c.world.userPersonId;
  if (u === null) return null;
  return c.ix.heldBy(u).find((j) => j.positionId === HEAD)?.teamId ?? null;
}

/** Passes a chair he leads the panel for waits for his pick before the head coach goes ahead (`user.panelPasses`; F-user-reach-0003 Assumption; Marlon 2026-11-26 14:27). */
export const USER_PANEL_PASSES = param('user.panelPasses');

/** The team where the user holds a staff chair under an AI head coach, or null. */
function userPanelTeam(c: Cycle): number | null {
  const u = c.world.userPersonId;
  if (u === null) return null;
  const j = c.ix.heldBy(u).find((x) => x.positionId !== HEAD && headJob(c, x.teamId)?.holderPersonId !== u);
  return j?.teamId ?? null;
}

/** Open chairs on a team whose panel the user leads (he is the first holder up the reporting line). */
function userLedSeats(c: Cycle, teamId: number, staff: positions.Staff): number[] {
  const u = c.world.userPersonId;
  if (u === null || !staff.seats.some((x) => x.holderPersonId === u)) return [];
  const appointer = appointerOf(c.world, teamId);
  return staff.seats.filter((x) => x.holderPersonId === null && x.positionId !== HEAD && interviews.panelFor(staff.seats, x.seatId, appointer)[0] === u).map((x) => x.seatId);
}

/** Chairs an AI head coach's fill skips this pass: the user leads their panel and has not left them to him. */
function userLedHold(c: Cycle, teamId: number, staff: positions.Staff): Set<number> | null {
  const u = c.world.userPersonId;
  if (u === null || headJob(c, teamId)?.holderPersonId === u) return null;
  const ids = userLedSeats(c, teamId, staff);
  if (ids.length === 0) return null;
  const rows = userStaffOf(c.world).seats;
  return new Set(ids.filter((id) => !rows.some((r) => r.seatId === id && r.role === 'panel' && r.status === 'delegated')));
}

/**
 * Every pass: apply his acts, hand delegated chairs on, and stage any open chair not yet searched. As head
 * coach these are his own staff's chairs (he offers, or hands a chair to the lead below him). As a
 * coordinator under an AI head coach they are the chairs whose panel he leads: he reads the same search,
 * recommends one candidate (the head coach makes the offer) or leaves it to the head coach, who goes ahead
 * on his own after USER_PANEL_PASSES passes without a word.
 */
function userStaffPass(c: Cycle): void {
  const user = c.world.userPersonId;
  const headTeam = userHeadTeam(c);
  const teamId = headTeam ?? userPanelTeam(c);
  const st = userStaffOf(c.world);
  if (user === null || teamId === null) {
    if (st.seats.length > 0) writeUserStaff(c.world, []);
    return;
  }
  const panel = headTeam === null;
  const headId = panel ? headJob(c, teamId)?.holderPersonId ?? null : user;
  if (headId === null) { if (st.seats.length > 0) writeUserStaff(c.world, []); return; }
  let staff = staffOf(c, teamId);
  const openOf = (s: positions.Staff): Set<number> => new Set(panel ? userLedSeats(c, teamId, s) : s.seats.filter((x) => x.holderPersonId === null && x.positionId !== HEAD).map((x) => x.seatId));
  const openIds = openOf(staff);
  if (openIds.size === 0 && st.seats.length === 0) return;
  // Searches for chairs that are no longer his or no longer open are closed.
  let rows = st.seats.filter((x) => x.teamId === teamId && (x.role === 'panel') === panel && (x.status === 'filled' ? x.season === c.season : openIds.has(x.seatId)));
  // A panel chair he left unanswered goes to the head coach once its wait is over.
  if (panel) {
    rows = rows.map((r) => {
      if (r.status !== 'open' || r.pending !== null) return r;
      const waited = (r.waited ?? 0) + 1;
      return waited >= USER_PANEL_PASSES ? { ...r, waited, pending: { kind: 'delegate' } as const } : { ...r, waited };
    });
  }
  const v = views(c.world);
  const prospects = prospectsOf(c, teamId);
  const delegated = new Set<number>();
  rows = rows.map((row) => {
    if (row.pending === null || !openIds.has(row.seatId)) return row;
    if (row.pending.kind === 'delegate') { delegated.add(row.seatId); return { ...row, pending: null, status: 'delegated' as const }; }
    const who = row.pending.personId;
    const job = c.world.jobs.get(row.seatId)!;
    const read = row.outcome.interviewed.find((i) => i.personId === who)?.read ?? interviews.param('accept.fitNeutral');
    const o = offerTo(c, job, who, prospects);
    const free = c.world.status.get(who) === 'active' && !isHeadAnywhere(c, who);
    const yes = free && stream(c.world.seed, STREAM_USER_STAFF, ['offer', row.seatId, who, c.season]).chance(possible(interviews.acceptWithFit(staffSearch.acceptChance(o.offer, o.view), read)));
    if (!yes) return { ...row, pending: null, offered: [...row.offered, who], declined: [...row.declined, who] };
    if (onStaff(staff, who)) {
      // Promoted from inside: his old chair opens and is staged below.
      const r = positions.fillVacancy(staff, row.seatId, c.world.date, (_s, id) => (id === row.seatId ? { kind: 'promote', personId: who } : { kind: 'post' }), { date: c.world.date, competitionId: null, tier: c.ctx.tierOfTeam(teamId), source: c.ctx.source });
      writeStaff(c, r.staff);
      for (const e of r.events) if (e.type === positions.EVENT.promoted) record(c, positions.EVENT.promoted, teamId, who, e.payload as Record<string, number | null>, { kind: 'job', id: row.seatId });
    } else {
      hire(c, teamId, job, who, o.offer.years);
    }
    staff = staffOf(c, teamId);
    return { ...row, pending: null, offered: [...row.offered, who], status: 'filled' as const, hired: who };
  });
  // Under an AI head coach a chair left to him goes back to his own fill.
  if (delegated.size > 0) { fillStaff(c, teamId, v, delegated, true); staff = staffOf(c, teamId); }
  // Stage every open chair with no live search (a chair whose search went stale over a season is searched again).
  const live = new Map(rows.map((x) => [x.seatId, x]));
  const staffIds = staff.seats.filter((x) => x.holderPersonId !== null && x.holderPersonId !== user && x.holderPersonId !== headId).map((x) => x.holderPersonId!);
  const taken = new Set<number>();
  const stageIds = openOf(staff);
  for (const seat of staff.seats.filter((x) => stageIds.has(x.seatId)).sort((a, b) => (b.rung ?? 0) - (a.rung ?? 0) || a.seatId - b.seatId)) {
    const had = live.get(seat.seatId);
    if (had && (had.status === 'delegated' || (had.status === 'open' && had.season === c.season && had.offered.length < had.outcome.interviewed.length))) continue;
    if (panel && had && had.season === c.season) continue;
    const sp = seatPool(c, staff, seat.seatId, headId, staffIds, taken, v);
    if (sp === null) { live.delete(seat.seatId); continue; }
    const res = interviews.runSearch({ opening: sp.opening, panel: sp.panel, pool: sp.listed, stream: stream(c.world.seed, STREAM_USER_STAFF, ['search', seat.seatId, c.season]), offer: () => false });
    const lead = panel ? headId : sp.panel.find((m) => m.lead)?.personId ?? null;
    live.set(seat.seatId, { seatId: seat.seatId, teamId, season: c.season, opening: sp.opening, outcome: { ...res, offered: [], declined: [], hired: null },
      referrals: sp.listed.filter((a) => res.shortlist.includes(a.personId)).map((a) => ({ personId: a.personId, referrals: a.referrals })), delegateTo: lead, pending: null, offered: [], declined: [], status: 'open', hired: null,
      ...(panel ? { role: 'panel' as const, waited: 0 } : {}) });
  }
  for (const [id, row] of live) if (row.status === 'filled' && row.season !== c.season) live.delete(id);
  writeUserStaff(c.world, [...live.values()]);
}

// ---------- the user applies for jobs (E2.3.3, E2.4.3, S6.4.1; Marlon 2026-11-26 14:26, 14:52) ----------
// At the offseason pass the chairs he could step into (his rung up to USER_REACH above it, a ladder chair a
// user may hold, on another team) are held open for USER_HOLD_PASSES weekly passes instead of filling at
// once, so he sees them on the job market. He applies (`applyForJob`); on the next pass the hiring panel
// shortlists the field with him in it. Shortlisted, he sits the interview on his screen: the panel's view
// questions (judged on fit only) and the graded work in the job's own tools. He submits (`submitInterview`);
// on the next pass the search runs with his answers and grades beside the AI candidates, in the same order
// and on the same stream every replay. Offered, he accepts or declines (`answerJobOffer`). A held chair he
// did not apply for fills as usual once the hold ends. All of it is user-only: a world with no user, or a
// user who never applies, runs as before apart from the held chairs' later fill.

/** Weekly passes a reachable chair waits for his application (`user.holdPasses`; F-user-reach-0002 Verified, assistants F-user-reach-0004 Assumption). */
export const USER_HOLD_PASSES = param('user.holdPasses');
/**
 * Rungs above his own he may apply for (`user.reach`; F-user-reach-0001 Verified). Head chairs use the K8.4.2
 * long-list rule instead (holdHeadsForUser).
 */
export const USER_REACH = param('user.reach');
/** `LiveWorld.systemState` key of his applications and the held chairs. */
export const USER_JOBS_KEY = 'world.turnover.userJobs';
const STREAM_USER_JOBS = 'world.turnover.userJobs';

/** `denied`: his club refused permission to interview (L4.2.1); the request never reached the hiring club. */
export type ApplicationStage = 'applied' | 'interview' | 'submitted' | 'offered' | 'accepted' | 'declined' | 'not_shortlisted' | 'not_offered' | 'denied' | 'closed';

export interface UserApplication {
  readonly seatId: number;
  readonly teamId: number;
  readonly season: number;
  readonly stage: ApplicationStage;
  /** Set once shortlisted: the opening, the panel (lead first) and the questions it asks. */
  readonly opening: interviews.Opening | null;
  readonly panel: readonly number[];
  readonly slate: readonly string[];
  /** What he said and his graded work, once submitted. */
  readonly answers: interviews.Answers;
  readonly practical: Readonly<Record<string, number>>;
  /** Pass by which he must submit; an unsubmitted interview goes in as it stands (unfinished work scores 0). */
  readonly dueTick: number;
  /** Head chairs: the coaches he names for his staff (E2.4.3 staff segment); absent until he names any. */
  readonly staffPlan?: readonly number[];
  /** His club's answer to the interview request (L4.2.1), once asked. */
  readonly permission?: { readonly needed: boolean; readonly granted: boolean; readonly ruleText: string };
  /** Head chairs he took: what became of each coach he named (absent when he named none). */
  readonly staffHires?: readonly StaffHire[];
}

export interface HeldChair { readonly seatId: number; readonly teamId: number; readonly untilTick: number }
export interface UserJobsState { readonly tick: number; readonly held: readonly HeldChair[]; readonly applications: readonly UserApplication[] }

const LIVE: ReadonlySet<ApplicationStage> = new Set(['applied', 'interview', 'submitted', 'offered', 'accepted', 'declined']);

export function userJobsOf(world: LiveWorld): UserJobsState {
  return (world.systemState.get(USER_JOBS_KEY) as UserJobsState | undefined) ?? { tick: 0, held: [], applications: [] };
}
function writeUserJobs(world: LiveWorld, s: UserJobsState): void {
  world.systemState.set(USER_JOBS_KEY, { tick: s.tick, held: [...s.held].sort((a, b) => a.seatId - b.seatId), applications: [...s.applications].sort((a, b) => a.seatId - b.seatId || a.season - b.season) });
}
function setApp(world: LiveWorld, seatId: number, f: (a: UserApplication) => UserApplication): void {
  const s = userJobsOf(world);
  writeUserJobs(world, { ...s, applications: s.applications.map((a) => (a.seatId === seatId && LIVE.has(a.stage) ? f(a) : a)) });
}
const liveApp = (s: UserJobsState, seatId: number): UserApplication | undefined => s.applications.find((a) => a.seatId === seatId && LIVE.has(a.stage));

/** Apply for a held chair. Taken up on the next pass. */
export function applyForJob(world: LiveWorld, seatId: number): StaffActResult {
  const s = userJobsOf(world);
  const held = s.held.find((h) => h.seatId === seatId);
  if (world.userPersonId === null) return { ok: false, key: 'apply.no_coach' };
  if (!held || !openToUser(world, world.jobs.get(seatId))) return { ok: false, key: 'apply.not_open' };
  if (liveApp(s, seatId)) return { ok: false, key: 'apply.already' };
  const app: UserApplication = { seatId, teamId: held.teamId, season: world.date.seasonYear, stage: 'applied', opening: null, panel: [], slate: [], answers: {}, practical: {}, dueTick: s.tick + 2 * USER_HOLD_PASSES };
  writeUserJobs(world, { ...s, applications: [...s.applications, app] });
  return { ok: true };
}

/** Hand in his interview: his answer per question (a question left out is declined) and his graded work by task id. */
export function submitInterview(world: LiveWorld, seatId: number, answers: interviews.Answers, practical: Readonly<Record<string, number>>): StaffActResult {
  const a = liveApp(userJobsOf(world), seatId);
  if (!a || a.stage !== 'interview') return { ok: false, key: 'apply.no_interview' };
  const keep = Object.fromEntries(Object.entries(answers).filter(([q]) => a.slate.includes(q)));
  setApp(world, seatId, (x) => ({ ...x, stage: 'submitted', answers: keep, practical: { ...practical } }));
  return { ok: true };
}

/** Name the coaches he would bring to a head chair (E2.4.3 staff segment), before his interview is judged. */
export function nameStaffPlan(world: LiveWorld, seatId: number, personIds: readonly number[]): StaffActResult {
  const a = liveApp(userJobsOf(world), seatId);
  const job = world.jobs.get(seatId);
  if (!a || !job || job.positionId !== HEAD) return { ok: false, key: 'apply.no_head_interview' };
  if (a.stage !== 'applied' && a.stage !== 'interview') return { ok: false, key: 'apply.no_interview' };
  // Order is chair order (the first name goes to the highest follow chair, as staffPlanOptions lists them).
  const ids = [...new Set(personIds)].filter((id) => id !== world.userPersonId && world.people.has(id));
  setApp(world, seatId, (x) => ({ ...x, staffPlan: ids }));
  return { ok: true };
}

/** One chair a staff plan names a coach for, highest first (the chairs `newStaff` fills, E2.3.4 rule 2). */
export interface PlanChair { readonly seatId: number; readonly catalogueId: string; readonly rung: number; readonly holderPersonId: number | null }
/** A coach he could name: one he has worked with (shared staff seasons, strongest tie first). */
export interface PlanChoice { readonly personId: number; readonly tie: number; readonly rung: number; readonly teamId: number | null }

/**
 * What the staff plan form shows for a head chair he applied for: the chairs in the order names fill them, and
 * the coaches he can name. Only colleagues count (a name he never worked with is found out in the room,
 * staffPlanScore), so only they are offered; head coaches elsewhere are left out (they cannot follow).
 */
export function staffPlanOptions(world: LiveWorld, seatId: number): { readonly chairs: readonly PlanChair[]; readonly choices: readonly PlanChoice[] } | null {
  const user = world.userPersonId;
  const head = world.jobs.get(seatId);
  if (user === null || !head || head.positionId !== HEAD) return null;
  const chairs: PlanChair[] = [...world.jobs.values()]
    .filter((j) => j.teamId === head.teamId && j.positionId !== HEAD && j.rung >= param('coach.followMinRung') && !positions.CATALOGUE.job(j.catalogueId).titleOnTop)
    .sort((a, b) => b.rung - a.rung || a.id - b.id)
    .map((j) => ({ seatId: j.id, catalogueId: j.catalogueId, rung: j.rung, holderPersonId: j.holderPersonId }));
  const v = views(world);
  const held = new Map<number, JobRecord>();
  for (const j of world.jobs.values()) if (j.holderPersonId !== null && (!held.has(j.holderPersonId) || j.rung > held.get(j.holderPersonId)!.rung)) held.set(j.holderPersonId, j);
  const choices: PlanChoice[] = v.colleagues(user)
    .filter((id) => world.status.get(id) === 'active' && world.people.get(id) && coachRole(world.people.get(id)!) && held.get(id)?.positionId !== HEAD)
    .map((id) => ({ personId: id, tie: v.tie(user, id), rung: held.get(id)?.rung ?? 0, teamId: held.get(id)?.teamId ?? null }));
  return { chairs, choices };
}

/** Accept or decline an offer; the move happens on the next pass. */
export function answerJobOffer(world: LiveWorld, seatId: number, accept: boolean): StaffActResult {
  const a = liveApp(userJobsOf(world), seatId);
  if (!a || a.stage !== 'offered') return { ok: false, key: 'apply.no_offer' };
  setApp(world, seatId, (x) => ({ ...x, stage: accept ? 'accepted' : 'declined' }));
  // Taking one job withdraws him from every other search he is still in (their chairs go back to the field).
  if (accept) for (const o of userJobsOf(world).applications) if (o.seatId !== seatId && LIVE.has(o.stage) && o.stage !== 'declined') setApp(world, o.seatId, (x) => ({ ...x, stage: 'declined' }));
  return { ok: true };
}


/** A chair he can still apply for or be hired into: vacant, or a head chair someone holds as interim (K8.4.2). */
function openToUser(world: LiveWorld, j: JobRecord | undefined): boolean {
  if (!j) return false;
  // A chair on a team with no season he can play is never his (seatableTeam): taking it would stop his season.
  if (!seatableTeam(world, j.teamId)) return false;
  if (j.holderPersonId === null) return true;
  return j.positionId === HEAD && j.holding === 'interim' && j.holderPersonId !== world.userPersonId;
}

/**
 * Head chairs he could step into now (K8.4.2 long list, the same rule an AI coach meets): open or interim,
 * a ladder chair a user may hold, and either on his own team's staff or his rung at least coach.headMinRung
 * and below the chair's (a lower head chair counts, so a head coach can move up).
 */
function reachableHeads(c: Cycle, user: number): JobRecord[] {
  const seats = c.ix.heldBy(user);
  const mine = currentRung(c, user);
  const ownStaff = new Set(seats.filter((j) => j.positionId !== HEAD).map((j) => j.teamId));
  const out: JobRecord[] = [];
  for (const t of c.world.teams) {
    if (!needsHead(c, t.id)) continue;
    const j = headJob(c, t.id)!;
    if (!openToUser(c.world, j)) continue;
    if (!ownStaff.has(t.id) && !(mine >= param('coach.headMinRung') && mine < j.rung)) continue;
    const row = positions.CATALOGUE.jobs.find((r) => r.id === j.catalogueId);
    if (!row || !row.userHoldable || !row.onLadder) continue;
    out.push(j);
  }
  return out.sort((a, b) => a.id - b.id);
}

/** Offseason, before the head searches: hold the head chairs he could apply for. Returns their teams. */
function holdHeadsForUser(c: Cycle): Set<number> {
  const user = c.world.userPersonId;
  if (user === null) return new Set();
  const s = userJobsOf(c.world);
  const held = new Map(s.held.map((h) => [h.seatId, h]));
  for (const j of reachableHeads(c, user)) if (!held.has(j.id)) held.set(j.id, { seatId: j.id, teamId: j.teamId, untilTick: s.tick + USER_HOLD_PASSES });
  writeUserJobs(c.world, { ...s, held: [...held.values()] });
  return heldHeadTeams(c);
}

/** Teams whose head chair is held for him now. */
function heldHeadTeams(c: Cycle): Set<number> {
  return new Set(userJobsOf(c.world).held.filter((h) => c.world.jobs.get(h.seatId)?.positionId === HEAD).map((h) => h.teamId));
}

/** Head searches in order, each hire's emptied head chairs joining the back of the queue; held chairs wait. Returns the teams searched. */
function runHeadQueue(c: Cycle, queue: number[], v: Views, held: ReadonlySet<number>): Set<number> {
  const searched = new Map<number, number>();
  while (queue.length > 0) {
    const teamId = queue.shift()!;
    if (!needsHead(c, teamId) || held.has(teamId)) continue;
    const n = (searched.get(teamId) ?? 0) + 1;
    searched.set(teamId, n);
    if (n > 3) { bump(c, 'head_search_capped'); continue; }
    for (const t of headSearch(c, teamId, v).emptied) queue.push(t);
  }
  return new Set(searched.keys());
}

const vacantStaffSeats = (c: Cycle): Set<number> => new Set([...c.world.jobs.values()].filter((j) => j.holderPersonId === null && j.positionId !== HEAD).map((j) => j.id));

/**
 * After the offseason: run the head search for one held chair (with his bid when he sat the interview), then
 * the searches its hire set off, then fill the staff chairs those moves opened. True when the offer is his.
 */
function settleHead(c: Cycle, teamId: number, v: Views, bid?: HeadBid): boolean {
  if (!needsHead(c, teamId)) return false;
  const before = vacantStaffSeats(c);
  const r = headSearch(c, teamId, v, bid);
  if (r.offeredUser) return true;
  const held = heldHeadTeams(c);
  held.delete(teamId);
  const touched = runHeadQueue(c, [...r.emptied], v, held);
  touched.add(teamId);
  for (const id of vacantStaffSeats(c)) if (!before.has(id)) touched.add(c.world.jobs.get(id)!.teamId);
  for (const t of [...touched].sort((a, b) => a - b)) fillStaff(c, t, v);
  return false;
}

/**
 * He takes a head chair: the interim (if any) goes to the pool, he is hired, and the chairs he left fill as
 * usual. His new staff is his to hire (userStaffPass stages each open chair from the next pass); the inherited
 * staff stays until he decides otherwise (X8.4.1 review is his, not the world's).
 */
/** What became of one coach he named for his staff once he took the head chair (E2.4.3, X8.4.1, L4.2.1). */
export type StaffHireOutcome = 'hired' | 'already_on_staff' | 'would_not_come' | 'permission_refused' | 'no_chair';
export interface StaffHire { readonly personId: number; readonly seatId: number | null; readonly outcome: StaffHireOutcome; readonly ruleText?: string }

/**
 * He took a head chair: the coaches he named come to the chairs they were named for, in chair order, as an AI
 * head coach's colleagues do (`newStaff`). A name is hired only if he would truly come, on the same keyed
 * follow draw his interview's staff segment read (so what the panel judged is what happens), and his club
 * lets him talk (`permissionFor`: a promotion or head job cannot be blocked, a lateral move can, at the
 * sourced share). A chair's incumbent goes to the open market (X8.4.1 release); the chair a hire leaves is
 * filled by its own team on this pass.
 */
function bringNamedStaff(c: Cycle, teamId: number, user: number, plan: readonly number[], v: Views): StaffHire[] {
  const s0 = staffOf(c, teamId);
  const chairs = followChairs(s0);
  const out: StaffHire[] = [];
  const refill = new Map<number, Set<number>>();
  plan.forEach((id, i) => {
    const chair = chairs[i];
    if (chair === undefined) { out.push({ personId: id, seatId: null, outcome: 'no_chair' }); return; }
    if (onStaff(staffOf(c, teamId), id)) { out.push({ personId: id, seatId: chair.seatId, outcome: 'already_on_staff' }); return; }
    const comes = v.tie(user, id) > 0 && c.world.status.get(id) === 'active' && !isHeadAnywhere(c, id)
      && positions.decideFollow(id, currentRung(c, id), chair.rung, stream(c.world.seed, STREAM_COACHES, ['follow', teamId, chair.seatId, id, c.season]));
    if (!comes) { out.push({ personId: id, seatId: chair.seatId, outcome: 'would_not_come' }); return; }
    const job = c.world.jobs.get(chair.seatId)!;
    const p = permissionFor(c.world, id, job);
    if (!p.granted) { out.push({ personId: id, seatId: chair.seatId, outcome: 'permission_refused', ruleText: p.ruleText }); bump(c, 'user_plan_refused'); return; }
    const incumbent = job.holderPersonId;
    if (incumbent !== null && incumbent !== id) {
      c.ix.set({ ...job, holderPersonId: null, holderSince: null, vacantSince: c.world.date, holding: 'permanent' });
      c.st.careers.set(incumbent, { lastRung: job.rung, side: sideOf(job), outSince: null });
      toPool(c, incumbent);
      open(c, teamId, job.rung, 'released');
      record(c, positions.EVENT.released, teamId, incumbent, { seatId: job.id }, { kind: 'job', id: job.id });
    }
    for (const j of c.ix.heldBy(id)) if (j.teamId !== teamId && j.positionId !== HEAD) refill.set(j.teamId, (refill.get(j.teamId) ?? new Set()).add(j.id));
    hire(c, teamId, c.world.jobs.get(job.id)!, id, stream(c.world.seed, STREAM_COACHES, ['years', job.id, id, c.season]).int(1, genParam('contract.staffMaxYears')));
    record(c, positions.EVENT.followed, teamId, id, { fromTeamId: teamId, rung: job.rung }, { kind: 'person', id });
    bump(c, 'user_plan_hired');
    out.push({ personId: id, seatId: job.id, outcome: 'hired' });
  });
  for (const [t, seats] of [...refill].sort((a, b) => a[0] - b[0])) fillStaff(c, t, v, seats);
  return out;
}

function takeHead(c: Cycle, teamId: number, user: number, v: Views, plan: readonly number[] = []): StaffHire[] {
  const job = headJob(c, teamId)!;
  const interim = job.holding === 'interim' ? job.holderPersonId : null;
  const left = c.ix.heldBy(user).filter((j) => j.id !== job.id);
  if (interim !== null && interim !== user) {
    c.ix.set({ ...c.world.jobs.get(job.id)!, holderPersonId: null, holderSince: null, vacantSince: c.world.date, holding: 'permanent' });
    toPool(c, interim);
  }
  const prior = c.st.heads.get(teamId);
  hire(c, teamId, c.world.jobs.get(job.id)!, user, offerTo(c, job, user, prospectsOf(c, teamId)).offer.years);
  c.st.heads.set(teamId, newHead(user, 'hired', stakeholders.situationAtHiring(expShareOf(c, teamId), false, false, false), prior));
  bump(c, 'user_head_hired');
  for (const j of left) {
    if (j.teamId === teamId) continue;
    if (j.positionId === HEAD) { c.st.heads.delete(j.teamId); settleHead(c, j.teamId, v); } else fillStaff(c, j.teamId, v, new Set([j.id]));
  }
  return plan.length > 0 ? bringNamedStaff(c, teamId, user, plan, v) : [];
}

/** The chairs he could step into now: open, a ladder chair a user may hold, on another team, his rung up to USER_REACH above. */
function reachable(c: Cycle, user: number): JobRecord[] {
  const mine = currentRung(c, user);
  const ownTeams = new Set(c.ix.heldBy(user).map((j) => j.teamId));
  const out: JobRecord[] = [];
  for (const j of c.world.jobs.values()) {
    if (j.holderPersonId !== null || j.positionId === HEAD || ownTeams.has(j.teamId) || !isActive(c.world, j.teamId) || !seatableTeam(c.world, j.teamId)) continue;
    if (j.rung < mine || j.rung > mine + USER_REACH) continue;
    const row = positions.CATALOGUE.jobs.find((r) => r.id === j.catalogueId);
    if (!row || !row.userHoldable || !row.onLadder) continue;
    out.push(j);
  }
  return out.sort((a, b) => a.id - b.id);
}

/** Offseason, before the staffs fill: hold the chairs he could apply for. */
function holdForUser(c: Cycle): Set<number> {
  const user = c.world.userPersonId;
  if (user === null) return new Set();
  const s = userJobsOf(c.world);
  const held = new Map(s.held.map((h) => [h.seatId, h]));
  for (const j of reachable(c, user)) if (!held.has(j.id)) held.set(j.id, { seatId: j.id, teamId: j.teamId, untilTick: s.tick + USER_HOLD_PASSES });
  writeUserJobs(c.world, { ...s, held: [...held.values()] });
  return new Set(held.keys());
}

/** He as an applicant for one chair: no views to draw (null beliefs), his record and ties as anyone's. */
function userApplicant(c: Cycle, v: Views, user: number, leadId: number, a: UserApplication | null): interviews.Applicant {
  return {
    personId: user, beliefs: null, record: v.record(user) ?? 0.5, tie: v.tie(leadId, user), referrals: referralsOf(v, user, leadId, null),
    ...(a && a.stage !== 'applied' ? { answers: a.answers, practical: a.practical } : {}),
  };
}

/** Every pass: shortlist his applications, run the searches he sat, move him on an accepted offer, release expired holds. */
function userJobsPass(c: Cycle): void {
  const user = c.world.userPersonId;
  const s0 = userJobsOf(c.world);
  if (user === null || (s0.held.length === 0 && s0.applications.length === 0)) return;
  const tick = s0.tick + 1;
  writeUserJobs(c.world, { ...s0, tick });
  // Staff chairs still held wait for him in any fill this pass sets off.
  HELD.set(c, new Set(s0.held.map((h) => h.seatId)));
  const v = views(c.world);
  const releases = new Map<number, Set<number>>();
  const release = (teamId: number, seatId: number): void => { const m = releases.get(teamId) ?? new Set(); m.add(seatId); releases.set(teamId, m); };
  const headReleases = new Set<number>();
  for (const a of userJobsOf(c.world).applications.filter((x) => LIVE.has(x.stage))) {
    const job = c.world.jobs.get(a.seatId);
    if (!job || !openToUser(c.world, job)) { setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'closed' })); continue; }
    if (a.stage === 'applied') {
      // L4.2.1: the hiring club asks his club first; a refusal ends the request before any list is drawn.
      const p = userPermission(c.world, user, job);
      setApp(c.world, a.seatId, (x) => ({ ...x, permission: { needed: p.needed, granted: p.granted, ruleText: p.ruleText } }));
      if (!p.granted) {
        setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'denied' }));
        bump(c, 'user_permission_denied');
        if (job.positionId === HEAD) headReleases.add(a.teamId); else release(a.teamId, a.seatId);
        continue;
      }
    }
    if (job.positionId === HEAD) { headApplication(c, v, user, a, tick, headReleases); continue; }
    const staff = staffOf(c, a.teamId);
    const headId = headJob(c, a.teamId)?.holderPersonId ?? null;
    if (headId === null) continue;
    const staffIds = staff.seats.filter((x) => x.holderPersonId !== null && x.holderPersonId !== headId).map((x) => x.holderPersonId!);
    if (a.stage === 'applied') {
      const sp = seatPool(c, staff, a.seatId, headId, staffIds, new Set([user]), v);
      const panel = panelOf(c, staff, a.seatId);
      const leadId = panel[0]?.personId ?? headId;
      const opening = sp?.opening ?? openingOf(staff, positions.seat(staff, a.seatId));
      const me = userApplicant(c, v, user, leadId, null);
      const listed = interviews.shortlist(opening, [...(sp?.listed ?? []), me]);
      if (!listed.some((x) => x.personId === user)) { setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'not_shortlisted' })); continue; }
      setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'interview', opening, panel: panel.map((m) => m.personId), slate: interviews.slate(opening, panel).map((q) => q.id), dueTick: tick + USER_HOLD_PASSES }));
      continue;
    }
    if (a.stage === 'interview' && tick < a.dueTick) continue;
    if (a.stage === 'interview' || a.stage === 'submitted') {
      const sp = seatPool(c, staff, a.seatId, headId, staffIds, new Set([user]), v);
      const panel = panelOf(c, staff, a.seatId);
      const leadId = panel[0]?.personId ?? headId;
      const opening = a.opening ?? sp?.opening ?? openingOf(staff, positions.seat(staff, a.seatId));
      const me: interviews.Applicant = { ...userApplicant(c, v, user, leadId, null), answers: a.answers, practical: a.practical };
      // He was shortlisted: he stays in the room even if the field has changed since.
      let room = [...interviews.shortlist(opening, [...(sp?.listed ?? []), me])];
      if (!room.some((x) => x.personId === user)) room = [...room.slice(0, room.length - 1), me];
      const sr = stream(c.world.seed, STREAM_USER_JOBS, ['search', a.seatId, a.season]);
      const prospects = prospectsOf(c, a.teamId);
      let offeredUser = false;
      const res = interviews.runSearch({
        opening, panel, pool: room, stream: sr,
        offer: (id, read) => {
          if (id === user) { offeredUser = true; return true; }
          const o = offerTo(c, job, id, prospects);
          return sr.chance(possible(interviews.acceptWithFit(staffSearch.acceptChance(o.offer, o.view), read)));
        },
      });
      if (offeredUser) { setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'offered' })); continue; }
      setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'not_offered' }));
      const who = res.hired;
      if (who !== null && !onStaff(staff, who)) { hire(c, a.teamId, job, who, offerTo(c, job, who, prospects).offer.years); bump(c, 'staff_hired'); }
      else release(a.teamId, a.seatId);
      continue;
    }
    if (a.stage === 'accepted') {
      hire(c, a.teamId, job, user, offerTo(c, job, user, prospectsOf(c, a.teamId)).offer.years);
      setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'closed' }));
      continue;
    }
    if (a.stage === 'declined') { setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'closed' })); release(a.teamId, a.seatId); }
  }
  // Holds that ran out with no live application, or whose chair filled, end.
  const st = userJobsOf(c.world);
  const keep: HeldChair[] = [];
  for (const h of st.held) {
    const job = c.world.jobs.get(h.seatId);
    if (!openToUser(c.world, job) || (job!.positionId === HEAD && !needsHead(c, h.teamId))) continue;
    const app = liveApp(st, h.seatId);
    if (app || tick < h.untilTick) { keep.push(h); continue; }
    if (job!.positionId === HEAD) headReleases.add(h.teamId); else release(h.teamId, h.seatId);
  }
  const headSeats = new Set([...headReleases].map((t) => headJob(c, t)!.id));
  writeUserJobs(c.world, { ...st, held: keep.filter((h) => !releases.get(h.teamId)?.has(h.seatId) && !headSeats.has(h.seatId)) });
  HELD.set(c, new Set(userJobsOf(c.world).held.map((h) => h.seatId)));
  for (const [teamId, seats] of [...releases].sort((a, b) => a[0] - b[0])) fillStaff(c, teamId, v, seats);
  for (const teamId of [...headReleases].sort((a, b) => a - b)) settleHead(c, teamId, v);
}

/** One head-chair application through its stages (E2.4.3): the appointer's list, his interview, the search with him in the room, his answer. */
function headApplication(c: Cycle, v: Views, user: number, a: UserApplication, tick: number, headReleases: Set<number>): void {
  if (a.stage === 'applied') {
    const r = headShortlist(c, a.teamId, v, user);
    if (!r.listed) { setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'not_shortlisted' })); return; }
    setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'interview', opening: r.opening, panel: r.panel.map((m) => m.personId), slate: interviews.slate(r.opening, r.panel).map((q) => q.id), dueTick: tick + USER_HOLD_PASSES }));
    return;
  }
  if (a.stage === 'interview' && tick < a.dueTick) return;
  if (a.stage === 'interview' || a.stage === 'submitted') {
    // The search runs now, with him in the room; when the offer is not his the chair is filled in the same pass.
    const offered = settleHead(c, a.teamId, v, { user, answers: a.answers, practical: a.practical, staffPlan: a.staffPlan ?? [] });
    setApp(c.world, a.seatId, (x) => ({ ...x, stage: offered ? 'offered' : 'not_offered' }));
    return;
  }
  if (a.stage === 'accepted') {
    const hires = takeHead(c, a.teamId, user, v, a.staffPlan ?? []);
    setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'closed', ...(hires.length > 0 ? { staffHires: hires } : {}) }));
    return;
  }
  if (a.stage === 'declined') { setApp(c.world, a.seatId, (x) => ({ ...x, stage: 'closed' })); headReleases.add(a.teamId); }
}

function offseason(c: Cycle, last: readonly GameResult[]): void {
  const lines = seasonLines(last);
  mainReviews(c, lines);
  unitReviews(c, lines);
  staffReviews(c, lines);
  refitStrength(c, last);
  c.st.bottomDemand = 0;
  retirements(c);
  renewals(c);
  const v = views(c.world);
  // Worst record first, as every other offseason choice (C7.2.1), ties by id.
  const order = c.world.teams.filter((t) => isActive(c.world, t.id)).map((t) => t.id)
    .sort((a, b) => lastShare(c, a) - lastShare(c, b) || a - b);
  // Head chairs he could step into wait for his application (userJobsPass searches them later).
  const heldHeads = holdHeadsForUser(c);
  const queue = order.filter((id) => needsHead(c, id) && !heldHeads.has(id));
  runHeadQueue(c, queue, v, heldHeads);
  for (const teamId of order) if (!c.st.heads.has(teamId)) {
    const job = headJob(c, teamId);
    if (job?.holderPersonId != null) c.st.heads.set(teamId, newHead(job.holderPersonId, 'hired', 'steady', undefined));
  }
  HELD.set(c, holdForUser(c));
  for (const teamId of order) fillStaff(c, teamId, v);
  // A second pass catches chairs a later team's hire emptied.
  for (const teamId of order) fillStaff(c, teamId, v);
}

function needsHead(c: Cycle, teamId: number): boolean {
  const job = headJob(c, teamId);
  if (!job || !isActive(c.world, teamId)) return false;
  if (job.holderPersonId === c.world.userPersonId && job.holderPersonId !== null) return false;
  return job.holderPersonId === null || job.holding === 'interim';
}

/** A head coach seated outside a pass (the user's named first job, E1.6.2) starts as hired, as at the first run (E4.2.1 rule 1). */
export function startHeadState(world: LiveWorld, teamId: number, personId: number): void {
  const st = coachState(world);
  st.heads.set(teamId, newHead(personId, 'hired', 'steady', st.heads.get(teamId)));
}

/** The first time the step runs: every sitting head coach starts as hired (E4.2.1 rule 1). */
function seed(c: Cycle): void {
  for (const t of [...c.world.teams].sort((a, b) => a.id - b.id)) {
    const job = headJob(c, t.id);
    if (job?.holderPersonId != null && !c.st.heads.has(t.id)) c.st.heads.set(t.id, newHead(job.holderPersonId, 'hired', 'steady', undefined));
  }
}

/**
 * The coach half of the K7 `moves` step. Bind it before `rosterMovesStep` (see `movesStep`): the offseason
 * part runs on the first pass of a season, the confidence part on every pass.
 */
export function coachMovesStep(b: TurnoverBinding): StepHandler {
  const deciders = new Map<string, stakeholders.DecisionMakerProfile>();
  return (ctx) => {
    const { world } = ctx;
    const st = coachState(world);
    const c: Cycle = { ix: new JobIndex(world), ctx, world, b, st, season: world.date.seasonYear, counts: {}, deciders };
    if (st.heads.size === 0) seed(c);
    let offseasonRan = false;
    if (st.results !== null && st.results !== world.results) {
      if (st.resultsYear === world.date.seasonYear) {
        // Same season in a revived world: the world's array is the live one (it holds every row the copy holds).
        st.results = world.results;
      } else {
        offseason(c, st.results);
        st.results = null;
        offseasonRan = true;
      }
    }
    if (st.results === null) { st.results = world.results; st.resultsYear = world.date.seasonYear; st.seen = 0; }
    inSeason(c);
    userStaffPass(c);
    userJobsPass(c);
    let conf = 0;
    for (const h of st.heads.values()) conf += h.conf.value;
    return { coachOffseason: offseasonRan, heads: st.heads.size, confidenceSum: Math.round(conf * 1000) / 1000, ...c.counts };
  };
}

/**
 * His job hunt before his first season (S2, S6): the user-jobs part of the coach cycle run on its own, with the
 * calendar standing still. Each call is one turn of the hiring winter: the panels shortlist his applications, the
 * searches he sat run with him in the room, an accepted offer seats him, and holds that ran out end (the chair
 * then fills from the pool like any other). The rest of the coach cycle and the roster cycle wait for the first
 * weekly pass, as they always do. Returns the pass's counts.
 */
export function runJobHuntPass(world: LiveWorld, b: TurnoverBinding): Readonly<Record<string, number>> {
  const counts: Record<string, number> = {};
  runSidePass(world, 'moves', 'job_hunt', (ctx) => {
    const st = coachState(world);
    const c: Cycle = { ix: new JobIndex(world), ctx, world, b, st, season: world.date.seasonYear, counts, deciders: new Map() };
    if (st.heads.size === 0) seed(c);
    userJobsPass(c);
    return { ...counts };
  });
  return counts;
}

/** The whole K7 `moves` step: coaching changes first, then off-ladder staff when bound, then the roster cycle (C4 order). */
export function movesStep(b: TurnoverBinding, roster: StepHandler, opts: { readonly offLadder?: OffLadderOptions } = {}): StepHandler {
  const coaches = coachMovesStep(b);
  // OL-04: off-ladder turnover only where bound (careers); the master history keeps its fixed behaviour.
  const offLadder = opts.offLadder ? offLadderStep(opts.offLadder) : null;
  return (ctx) => {
    const a = coaches(ctx) ?? {};
    const o = offLadder ? offLadder(ctx) ?? {} : {};
    const r = roster(ctx) ?? {};
    return { ...a, ...o, ...r };
  };
}

