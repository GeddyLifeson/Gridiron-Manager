// The seat team's depth chart in the live world (team.depth_chart, M2; career-wiring audit item 7). The chart is
// kept in the world's system state (`career.depthChart`), so it rides in the career save with the world. Until
// the user edits it, the staff's opening chart over the club's roster stands (read-models depth-chart units.ts).
// Every edit goes through `applyDepthEdit` (its refusals name the rule) and is written back at once; the season
// session plays the seat's games from it (`SeasonPlay.setDepthChart`, through `seatDepthOf`).
//
// The staff's order for the opening chart: accrued seasons (demonstrated service, never a true rating, K9), unless
// the host passes the staff's own order (observed grades). Roster changes since the chart was saved: a player who
// left drops off every list; a newcomer is on the roster pickers and the backups of nothing until placed.
import { depth } from '@gm/league';
import type { loop } from '@gm/world';
import { applyDepthEdit, buildDepthChartView, type DepthChartInput, type PlayerCard } from '../read-models/depth-chart/index.ts';
import { groupOfPosition, openingChart, STANDARD_UNITS, type ChartPlayer } from '../read-models/depth-chart/units.ts';
import type { DepthChartView, DepthEdit } from '../read-models/depth-chart/types.ts';
import { ruleSetValues } from '@gm/rules-data';
import { ruleSetOf } from './team-cap.ts';
import type { SeatDepth } from './seat-depth.ts';

type LiveWorld = loop.LiveWorld;

/** `LiveWorld.systemState` key of the user's depth chart. */
export const DEPTH_CHART_KEY = 'career.depthChart';

interface StoredChart { readonly teamId: number; readonly chart: depth.DepthChart }

interface PersonLike {
  name?: { first?: string; last?: string; suffix?: string | null };
  playing?: { position?: string; eligibility?: { pro?: { accruedSeasons?: number } } };
}

export interface SeatDepthOptions {
  /** The staff's order of preference per person (higher first); accrued seasons when absent. */
  readonly rank?: (personId: number) => number;
}

function rosterOf(w: LiveWorld, teamId: number): number[] { return [...(w.rosters.get(teamId) ?? [])]; }
const personOf = (w: LiveWorld, id: number) => w.people.get(id) as PersonLike | undefined;
const service = (p: PersonLike | undefined) => p?.playing?.eligibility?.pro?.accruedSeasons ?? 0;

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
export function seatChart(w: LiveWorld, teamId: number, o: SeatDepthOptions = {}): depth.DepthChart {
  const roster = rosterOf(w, teamId);
  const saved = w.systemState.get(DEPTH_CHART_KEY) as StoredChart | undefined;
  if (saved && saved.teamId === teamId) return onRosterOnly(saved.chart, new Set(roster));
  const rank = o.rank ?? ((id: number) => service(personOf(w, id)));
  const players: ChartPlayer[] = roster.map((id) => ({ personId: id, position: personOf(w, id)?.playing?.position ?? '', rank: rank(id) }));
  return openingChart(teamId, w.week, players);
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
  return {
    clubId: teamId, chart: seatChart(w, teamId, o), defs: STANDARD_UNITS, people: people(w, teamId), cards: cards(w, teamId),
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
  return { chart: seatChart(w, teamId, o), defs: STANDARD_UNITS, people: people(w, teamId), actives: null };
}
