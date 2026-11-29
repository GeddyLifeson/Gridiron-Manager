// Health and availability for the seat club (H5, screens.json `team.health`): the trainer's daily report over the
// world's open medical cases (H5.1.2), filtered for the user's rung (H5.6.2 rule 1), and the coach's one lever on
// a case, pressure (D11.3.3, H5.3.1 rule 3): asking the trainer "can he go?", asking the player "can you give me a
// quarter?", overriding a snap cap. Every number and rule is the league medical module's; this file reads the world,
// resolves the user's viewer row, and writes a pressed case back into the world's health state, so the physician's
// next day (the health step) sees it. The shown case never carries a truth value (MA-48).
//
// ASSUMPTIONS (flagged until the L1 trust store and the contract reader reach this file): the player's trust in the
// coach is the scale middle (0.5) and no player is in a contract year. Both only move the chance the player agrees.
import { stream } from '@gm/engine-core';
import { medical } from '@gm/league';
import type { JobRecord, PersonRecord } from '@gm/schema';
import { health, type loop } from '@gm/world';
import { groupOfPosition } from '../read-models/depth-chart/units.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the coach's pressure log (D11.3.3: hidden rows, never a counter shown; N3 reads them). */
export const HEALTH_PRESSURE_KEY = 'career.health.pressure';
const STREAM_PRESSURE = 'app.health.pressure';

/** Kinds the screen offers. Injections and delaying surgery need a game-day hurt list and the surgery path, not bound yet. */
export const SEAT_PRESSURE_KINDS = ['ask_trainer', 'ask_player', 'override_snap_cap'] as const;
export type SeatPressureKind = (typeof SEAT_PRESSURE_KINDS)[number];

const ASSUMED_TRUST = 0.5;

export interface SeatHealthRow {
  readonly caseId: number;
  readonly personId: number;
  readonly name: string;
  readonly position: string;
  readonly typeId: string;
  readonly state: medical.MedicalState;
  readonly limits: medical.Limits | null;
  readonly rangeDays: readonly [number, number] | null;
  readonly protocolStep: number | null;
  readonly practice: medical.Participation;
  /** How many times the user has pressed this case (his own record; the screen shows his own acts). */
  readonly pressed: number;
  /** Kinds that would do anything on this case today (override needs a snap cap). */
  readonly kinds: readonly SeatPressureKind[];
}

export interface SeatHealthView {
  /** The medical viewer row the user's job maps to (H5.6.2). */
  readonly viewer: string;
  /** Team scope (head coach and above) or his own group. */
  readonly scope: 'team' | 'unit' | 'group';
  /** True when projected return ranges are shown at his rung. */
  readonly ranges: boolean;
  readonly rows: readonly SeatHealthRow[];
  /** The last pressure outcome, for the line under the table. */
  readonly last: SeatPressureOutcome | null;
}

export interface SeatPressureOutcome {
  readonly caseId: number;
  readonly personId: number;
  readonly kind: SeatPressureKind;
  readonly effective: boolean;
  /** The trainer's answer when a real person holds the chair and was asked. */
  readonly answer: string | null;
}

interface PressureStore { readonly log: readonly medical.PressureLogRow[]; readonly last: SeatPressureOutcome | null }

const personOf = (w: LiveWorld, id: number) => w.people.get(id) as (PersonRecord & { playing?: { position?: string } }) | undefined;

function nameOf(w: LiveWorld, id: number): string {
  const p = personOf(w, id) as { name?: { first?: string; last?: string } } | undefined;
  return [p?.name?.first, p?.name?.last].filter(Boolean).join(' ') || `#${id}`;
}

const SIDE_OF: Readonly<Record<string, 'offense' | 'defense' | 'special_teams'>> = {
  qb: 'offense', rb: 'offense', wr: 'offense', te: 'offense', ol: 'offense', dl: 'defense', lb: 'defense', db: 'defense', k: 'special_teams', p: 'special_teams', ls: 'special_teams',
};
const GROUP_OF_JOB: Readonly<Record<string, readonly string[]>> = {
  QB: ['qb'], RB: ['rb'], WR: ['wr'], TE: ['te'], OL: ['ol'], DL: ['dl'], LB: ['lb'], DB: ['db'], specialists: ['k', 'p', 'ls'],
};

/** The user's job on the club, the highest rung first; null when he holds none. */
function userJob(w: LiveWorld, teamId: number, userPersonId: number | null): JobRecord | null {
  if (userPersonId === null) return null;
  let best: JobRecord | null = null;
  for (const j of w.jobs.values()) if (j.teamId === teamId && j.holderPersonId === userPersonId && (!best || (j.rung ?? -1) > (best.rung ?? -1))) best = j;
  return best;
}

/**
 * The medical viewer row and the players he coaches (H5.6.2 rule 1, data/medical.json rungView). Head coach and the
 * whole-team chairs see the team; a coordinator (rung 6-7 on a side) his side; rung 4-5 position coaches, rung 3
 * quality control and rung 2 and below graduate assistants their group (or their side when the chair has no group).
 */
export function healthViewerOf(w: LiveWorld, teamId: number, userPersonId: number | null): medical.Viewer & { scope: 'team' | 'unit' | 'group' } {
  const roster = w.rosters.get(teamId) ?? [];
  const job = userJob(w, teamId, userPersonId);
  if (!job) return { role: 'head_coach', playerIds: [...roster], scope: 'team' }; // a quick start: the user runs the club
  const rung = job.rung ?? 0;
  const groupOf = (id: number) => groupOfPosition(personOf(w, id)?.playing?.position ?? '');
  const onSide = (side: string) => roster.filter((id) => { const g = groupOf(id); return g !== undefined && SIDE_OF[g] === side; });
  const inGroups = (gs: readonly string[]) => roster.filter((id) => { const g = groupOf(id); return g !== undefined && gs.includes(g); });
  if (rung >= 8 || job.side === 'whole_team') return { role: 'head_coach', playerIds: [...roster], scope: 'team' };
  const groups = GROUP_OF_JOB[job.positionGroup] ?? null;
  const own = groups ? inGroups(groups) : onSide(job.side);
  if (rung >= 6) return { role: 'coordinator', playerIds: onSide(job.side), scope: 'unit' };
  if (rung >= 4) return { role: 'position_coach', playerIds: own, scope: 'group' };
  if (rung === 3) return { role: 'quality_control', playerIds: own, scope: 'group' };
  return { role: 'graduate_assistant', playerIds: own, scope: 'group' };
}

function storeOf(w: LiveWorld): PressureStore {
  return (w.systemState.get(HEALTH_PRESSURE_KEY) as PressureStore | undefined) ?? { log: [], last: null };
}

const RANGE_ROLES = new Set(['head_coach', 'coordinator', 'position_coach']);

/** The seat's health screen: his filtered daily report with what he may press. */
export function seatHealthView(w: LiveWorld, teamId: number, userPersonId: number | null): SeatHealthView {
  const viewer = healthViewerOf(w, teamId, userPersonId);
  const state = health.healthOf(w);
  const entries = medical.reportFor(medical.dailyReport(state.cases, teamId), viewer);
  const store = storeOf(w);
  const rows = entries.map((e): SeatHealthRow => {
    const c = state.cases.find((x) => x.teamId === teamId && x.personId === e.personId && x.status === 'active' && x.shown.known)!;
    const kinds = SEAT_PRESSURE_KINDS.filter((k) => k !== 'override_snap_cap' || (e.limits?.snapCap ?? null) !== null);
    return {
      caseId: c.id, personId: e.personId, name: nameOf(w, e.personId), position: personOf(w, e.personId)?.playing?.position ?? '',
      typeId: e.typeId, state: e.state, limits: e.limits, rangeDays: e.rangeDays, protocolStep: e.protocolStep, practice: e.practice,
      pressed: store.log.filter((r) => r.caseId === c.id).length, kinds,
    };
  });
  return { viewer: viewer.role, scope: viewer.scope, ranges: RANGE_ROLES.has(viewer.role), rows, last: store.last };
}

/**
 * Presses one case (D11.3.3). Refuses (returns the reason) a case outside the user's report or a kind that does
 * nothing on it; otherwise writes the pressed case into the world's health state and logs the act. The draw is
 * seeded by world seed, case, kind and the number of earlier presses, so a replay gives the same answer.
 */
export function pressSeatCase(w: LiveWorld, teamId: number, userPersonId: number | null, caseId: number, kind: SeatPressureKind): string | null {
  const view = seatHealthView(w, teamId, userPersonId);
  const row = view.rows.find((r) => r.caseId === caseId);
  if (!row) return 'that player is not on your medical report';
  if (!row.kinds.includes(kind)) return 'he has no snap cap to override';
  const state = health.healthOf(w);
  const c = state.cases.find((x) => x.id === caseId)!;
  const day = health.dayOf(w.date);
  const store = storeOf(w);
  const person = personOf(w, c.personId);
  const toughness = Math.min(1, Math.max(0, (person?.traitBlock?.facets['toughness'] ?? 50) / 100));
  const trainer = health.clinicianOf(w, teamId, 'head_athletic_trainer');
  const s = stream(w.seed, STREAM_PRESSURE, [caseId, SEAT_PRESSURE_KINDS.indexOf(kind), store.log.length]);
  const r = medical.applyPressure(c, kind, day, { toughness, trust: ASSUMED_TRUST, contractYear: false }, s, trainer);
  w.systemState.set(health.HEALTH_KEY, { ...state, cases: state.cases.map((x) => (x.id === caseId ? r.case : x)) });
  const last: SeatPressureOutcome = { caseId, personId: c.personId, kind, effective: r.effective, answer: r.answer ?? null };
  w.systemState.set(HEALTH_PRESSURE_KEY, { log: [...store.log, r.log], last });
  return null;
}
