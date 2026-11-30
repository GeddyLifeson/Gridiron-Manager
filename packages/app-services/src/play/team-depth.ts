// The seat team's depth chart in the live world (team.depth_chart, M2; career-wiring audit item 7). The chart is
// kept in the world's system state (`career.depthChart`), so it rides in the career save with the world. Until
// the user edits it, the staff's opening chart over the club's roster stands (read-models depth-chart units.ts).
// Every edit goes through `applyDepthEdit` (its refusals name the rule) and is written back at once; the season
// session plays the seat's games from it (`SeasonPlay.setDepthChart`, through `seatDepthOf`).
//
// The staff's order for the opening chart: the club staff's observed grades (K9, `staffRank`), as the world's clubs
// dress, unless the host passes its own order. Roster changes since the chart was saved: a player who
// left drops off every list; a newcomer is on the roster pickers and the backups of nothing until placed.
import { depth } from '@gm/league';
import { stream } from '@gm/engine-core';
import { full } from '@gm/football-content';
import { turnover, type loop } from '@gm/world';
import { applyDepthEdit, buildDepthChartView, type DepthChartInput, type PlayerCard } from '../read-models/depth-chart/index.ts';
import { groupOfPosition, openingChart, schemeUnitDefs, type ChartPlayer, type TeamUnits } from '../read-models/depth-chart/units.ts';
import type { DepthChartView, DepthEdit } from '../read-models/depth-chart/types.ts';
import { ruleSetValues } from '@gm/rules-data';
import { ruleSetOf } from './team-cap.ts';
import type { SeatDepth } from './seat-depth.ts';

type LiveWorld = loop.LiveWorld;

/** Stream of a caller's personnel usage draw (keyed by the caller, his side and level: it follows him between jobs). */
export const STREAM_UNITS = 'world.coach.units';

/**
 * The club's units from its callers' systems (F14.1.1: below the head coach a caller works in the boss's system, so
 * the families are the head coach's; the usage is the caller's own, drawn once per caller, side and level). A club
 * with no coach in a chair keeps the standard units on that side's draw from a neutral key.
 */
export function teamUnits(w: LiveWorld, teamId: number): TeamUnits {
  const c = turnover.callersOf(w, teamId);
  const system = c.head ?? c.offense ?? c.defense;
  const fam = system === null ? { offense: 'family.off.pro-style', defense: 'family.def.four-down-one-high' } : turnover.familiesOf(w, system, c.level);
  const key = (side: string, id: number | null) => stream(w.seed, STREAM_UNITS, [id ?? -1 - teamId, side, c.level, fam[side as 'offense' | 'defense']]);
  return schemeUnitDefs(full.offenseUnits(fam.offense, c.level, key('offense', c.offense)), full.defenseUnits(fam.defense, key('defense', c.defense)));
}

/** `LiveWorld.systemState` key of the user's depth chart. */
export const DEPTH_CHART_KEY = 'career.depthChart';

interface StoredChart { readonly teamId: number; readonly chart: depth.DepthChart }

interface PersonLike {
  name?: { first?: string; last?: string; suffix?: string | null };
  playing?: { position?: string; eligibility?: { pro?: { accruedSeasons?: number } } };
}

export interface SeatDepthOptions {
  /** The staff's order of preference per person (higher first); the staff's observed grades (`staffRank`) when absent. */
  readonly rank?: (personId: number) => number;
}

function rosterOf(w: LiveWorld, teamId: number): number[] { return [...(w.rosters.get(teamId) ?? [])]; }
const personOf = (w: LiveWorld, id: number) => w.people.get(id) as PersonLike | undefined;
const service = (p: PersonLike | undefined) => p?.playing?.eligibility?.pro?.accruedSeasons ?? 0;

/**
 * The staff's order for the opening chart: the club staff's observed grade of each player (K9, never the truth), the
 * same order the world's own clubs dress by (world/season/gameday `worldTeam`), with accrued seasons breaking ties.
 * Before 2026-11-30 the opening chart ranked by accrued seasons alone, so on a world with no past every player tied
 * and the starters were simply the lowest person ids at each spot.
 */
export function staffRank(w: LiveWorld, teamId: number): (personId: number) => number {
  let grades: turnover.GradeContext | null = null;
  return (id) => {
    // A person with no attributes (a stub world) has nothing to grade: his service alone orders him.
    const rated = (w.people.get(id) as { playing?: { attributes?: unknown } } | undefined)?.playing?.attributes !== undefined;
    if (!rated) return service(personOf(w, id));
    grades ??= turnover.gradeContext(w, turnover.rosteredSet(w));
    return grades.grade(teamId, id) + service(personOf(w, id)) * 1e-6;
  };
}

/** The chart with players no longer on the roster taken off every list and the emergency card. */
function onRosterOnly(chart: depth.DepthChart, roster: ReadonlySet<number>): depth.DepthChart {
  const units: Record<string, Record<string, readonly number[]>> = {};
  for (const [unitId, lists] of Object.entries(chart.units)) {
    units[unitId] = {};
    for (const [job, ids] of Object.entries(lists)) units[unitId]![job] = ids.filter((id) => roster.has(id));
  }
  const emergency = Object.fromEntries(Object.entries(chart.emergency).filter(([, id]) => id !== undefined && roster.has(id)));
  return { ...chart, units, emergency };
}

/** The seat club's chart: the saved one (cleaned of departed players) or the staff's opening chart. */
export function seatChart(w: LiveWorld, teamId: number, o: SeatDepthOptions = {}, defs: readonly depth.UnitDef[] = teamUnits(w, teamId).defs): depth.DepthChart {
  const roster = rosterOf(w, teamId);
  // Read only when the staff draw the opening chart (the grade context reads the whole league's rostered players).
  const opening = () => {
    const rank = o.rank ?? staffRank(w, teamId);
    const players: ChartPlayer[] = roster.map((id) => ({ personId: id, position: personOf(w, id)?.playing?.position ?? '', rank: rank(id) }));
    return openingChart(teamId, w.week, players, defs);
  };
  const saved = w.systemState.get(DEPTH_CHART_KEY) as StoredChart | undefined;
  if (!saved || saved.teamId !== teamId) return opening();
  // A new caller can bring units the saved chart never had, or the same unit id with other jobs (a 3-4 base after a
  // 4-3): the staff fills those, the user's lists stand where the unit's jobs are unchanged, and units the system no
  // longer has are dropped.
  const kept = onRosterOnly(saved.chart, new Set(roster));
  const sameJobs = (d: depth.UnitDef) => {
    const have = kept.units[d.unitId];
    if (have === undefined) return false;
    const want = (d.base === undefined ? d.jobs : d.jobs.filter((x) => x.mapsTo !== undefined)).map((x) => x.job).sort();
    return Object.keys(have).sort().join() === want.join();
  };
  const fill = defs.every(sameJobs) ? {} : opening().units;
  const units = Object.fromEntries(defs.map((d) => [d.unitId, sameJobs(d) ? kept.units[d.unitId]! : fill[d.unitId] ?? {}]));
  return { ...kept, units };
}

function people(w: LiveWorld, teamId: number): depth.DepthPerson[] {
  return rosterOf(w, teamId).flatMap((id) => {
    const p = personOf(w, id);
    const group = groupOfPosition(p?.playing?.position ?? '');
    return group ? [{ personId: id, group, service: service(p), ...(group === 'ol' ? { lineCapable: true } : {}) }] : [];
  });
}

function cards(w: LiveWorld, teamId: number): PlayerCard[] {
  return rosterOf(w, teamId).map((id) => {
    const p = personOf(w, id);
    const name = [p?.name?.first, p?.name?.last, p?.name?.suffix].filter((x) => !!x).join(' ') || `#${id}`;
    return { personId: id, name, position: p?.playing?.position ?? '' };
  });
}

/** The read model's input for the seat club; `ruleSetId` is the season's rule set (`substitution.max_players`, B2). */
export function seatDepthInput(w: LiveWorld, teamId: number, level: 'pro' | 'college', ruleSetId: string, o: SeatDepthOptions = {}): DepthChartInput {
  const today = w.date.dayIndex;
  const defs = teamUnits(w, teamId).defs;
  return {
    clubId: teamId, chart: seatChart(w, teamId, o, defs), defs, people: people(w, teamId), cards: cards(w, teamId),
    rules: depth.depthRules(ruleSetOf(ruleSetValues(ruleSetId), level)), actives: null, battles: [], today, openerDay: today, locked: false,
  };
}

export function seatDepthView(w: LiveWorld, teamId: number, level: 'pro' | 'college', ruleSetId: string, o: SeatDepthOptions = {}): DepthChartView {
  return buildDepthChartView(seatDepthInput(w, teamId, level, ruleSetId, o));
}

/** Applies one edit and saves the chart; returns the refusal message, or null when it was applied. */
export function editSeatDepth(w: LiveWorld, teamId: number, level: 'pro' | 'college', ruleSetId: string, edit: DepthEdit, o: SeatDepthOptions = {}): string | null {
  const input = seatDepthInput(w, teamId, level, ruleSetId, o);
  const r = applyDepthEdit(input.chart, edit, input);
  if (!r.ok) return `${r.message} (${r.rule})`;
  w.systemState.set(DEPTH_CHART_KEY, { teamId, chart: r.chart } satisfies StoredChart);
  return null;
}

/** What the season session plays the seat's games from. */
export function seatDepthOf(w: LiveWorld, teamId: number, o: SeatDepthOptions = {}): SeatDepth {
  const defs = teamUnits(w, teamId).defs;
  return { chart: seatChart(w, teamId, o, defs), defs, people: people(w, teamId), actives: null };
}
