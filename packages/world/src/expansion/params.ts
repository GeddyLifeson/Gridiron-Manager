// Expansion tuning (Marlon 2026-11-29). Rule values (vote share, home territory, controlling equity, draft
// limits, award lead time, division sizes) are league rule keys with fact rows (expansion.* in
// data/league/*_expansion_2026.json), never stored here. Rows below are model weights: a derived fee scale
// (computed from sourced rows) and Assumptions until a source is held.
import type { ParamFile, TuningParam } from '@gm/schema';

type Row = readonly [string, number, number, number, string, 'bible' | 'assumption', string, string];

export const MODULE = 'world.expansion';
const ROWS: readonly Row[] = [
  // Fee as a multiple of the per-club cap of the application year. 2002: $700M fee (F-expansion-0005) over a
  // $71.101M cap (F-expansion-0034) = 9.85. 1999: $530M / $57.288M = 9.25; 1995: $140M / $37.1M = 3.77.
  // The latest real fee is used; the rise between 1995 and 1999 is in the notes.
  ['fee.capMultiple', 9.85, 1, 30, 'times the per-club cap', 'bible', 'MA-100', 'Computed from F-expansion-0005 and F-expansion-0034 (both 3+ groups)'],
  // Owners' weighing (vote.ts). Units: one club-year of shared revenue.
  ['vote.horizonYears', 10, 1, 40, 'years', 'assumption', 'MA-100', 'How far ahead an owner weighs a smaller share; no source read'],
  ['vote.committee', 1, 0, 10, 'club-years', 'assumption', 'MA-100', 'Weight of the expansion committee recommending; the 1999 Houston vote followed the recommendation 29-0 (F-expansion-0036), size not measured'],
  ['vote.stadium', 0.5, 0, 10, 'club-years', 'assumption', 'MA-100', 'Weight of a financed new stadium in the plan; no source read'],
  ['vote.spread', 1, 0.01, 10, 'club-years', 'assumption', 'MA-100', 'Everything else an owner weighs; no source read'],
  ['committee.bar', 0, -10, 10, 'club-years', 'assumption', 'MA-100', 'Committee recommends when the owners\' net value before draws is at least this'],
  // Shared revenue per club as a multiple of the per-club cap: the cap is the player cost share of revenue,
  // so revenue per club = cap / share; the national shared slice is a share of that.
  ['revenue.sharedShareOfTotal', 0.6, 0, 1, 'ratio', 'assumption', 'MA-100', 'Share of club revenue that is league-shared (national TV and licensing); no source read yet'],
  // Pitches (founding.ts): convincing other founding groups and a controlling investor.
  ['pitch.base', 0.05, 0, 1, 'chance', 'assumption', 'MA-100', 'Chance a pitch lands with no reputation in the weakest market'],
  ['pitch.reputation', 0.35, 0, 1, 'chance', 'assumption', 'MA-100', 'Added at full reputation'],
  ['pitch.market', 0.25, 0, 1, 'chance', 'assumption', 'MA-100', 'Added in the best market tier'],
  ['pitch.repeat', 0.05, 0, 1, 'chance', 'assumption', 'MA-100', 'Lost per earlier pitch to the same group'],
  ['pitch.perSeason', 6, 1, 52, 'pitches', 'assumption', 'MA-100', 'Pitches the user can make in a season next to his job (E7 time); no source read'],
  // Search ceiling for even shapes (shape.ts).
  ['shape.maxNewTeams', 8, 1, 16, 'clubs', 'assumption', 'MA-100', 'Largest group searched; the most the NFL ever admitted together after 1960 was two'],
  // Expansion draft stop: after its floor a new club stops when the best exposed player is worth no more than this share of a starter.
  ['draft.stopBelowShare', 0.5, 0, 1, 'ratio', 'assumption', 'MA-100', 'The Texans stopped at 19 once the cap floor was met (F-expansion-0017); the stop value itself is not measured'],
];

export const PARAMS: ParamFile = {
  module: MODULE,
  version: '1',
  params: ROWS.map(([name, value, min, max, unit, basis, leaf, constrainedBy]): TuningParam => ({
    name: `${MODULE}.${name}`, value, min, max, unit, belongsTo: MODULE, basis, leaf, constrainedBy, status: 'starting',
  })),
};

const BY_NAME = new Map<string, number>(PARAMS.params.map((p) => [p.name.slice(MODULE.length + 1), p.value]));

/** Reads an expansion constant by short name. Throws on an unknown name. */
export function param(name: string): number {
  const v = BY_NAME.get(name);
  if (v === undefined) throw new Error(`unknown world expansion parameter ${name}`);
  return v;
}
