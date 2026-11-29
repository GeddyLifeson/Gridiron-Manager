// Constants of the world's health binding (D11 off-screen). Every row is a named Assumption until the
// world holds generated medical staff (L4) and a daily consultant roster; the medical numbers themselves
// (recovery, setbacks, protocol, re-injury) stay in league.medical.
import type { ParamFile, TuningParam } from '@gm/schema';

type Row = readonly [string, number, number, number, string, 'bible' | 'assumption', string, string];

export const MODULE = 'world.health';
const ROWS: readonly Row[] = [
  // D11.3.2 "skill" of the club's medical staff, 0 to 1. The world generates no physicians or trainers yet,
  // so every club's staff sits at the middle of the scale (the value the league.medical tests use).
  ['staff.diagnosticAccuracy', 0.5, 0, 1, 'ratio', 'assumption', 'D11.3.2', 'Middle of the 0 to 1 scale until medical staff are generated people (L4). No source read'],
  // D11.3.1 caution: a cautious physician clears later.
  ['staff.caution', 0.5, 0, 1, 'ratio', 'assumption', 'D11.3.1', 'Middle of the 0 to 1 scale until medical staff are generated people (L4). No source read'],
  // D11.4.2: an independent consultant is on call every day to confirm a concussion clearance (1) or never (0).
  ['consultant.availableDaily', 1, 0, 1, 'boolean', 'assumption', 'D11.4.2', 'Consultants are designated per club for the league year (F-injury-0002 covers game days only). No source read for other days'],
  // D11.4.2 prior-concussion effect looks back this far; older concussion days are dropped from the person summary.
  ['history.concussionKeepDays', 3653, 365, 36525, 'days', 'assumption', 'D11.4.2', 'Ten years, longer than league.medical priorConcussionWindowDays, so the summary never cuts what the protocol reads. Storage bound only'],
  // Long (10+ games, mostly season-ending) share of a region's game injuries, D11.2.1. The top band of the engine's severity
  // seed takes it: the region's severe catalogue row where one exists (knee ACL tear, calf Achilles rupture, foot Lisfranc),
  // else the region row held out long.minDays to long.maxDays. Concussions keep the symptom model and take no share.
  ['long.hamstring', 0.134, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.knee', 0.309, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.ankle', 0.169, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.shoulder', 0.512, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.calf', 0.288, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.groin', 0.31, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.ribs', 0.112, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.hand', 0.076, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.foot', 0.231, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.hip', 0.151, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.quadriceps', 0.113, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.elbow', 0.541, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.neck', 0.479, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.back', 0.351, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.illness', 0.185, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.toe', 0.22, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  ['long.all_other', 0.225, 0, 1, 'share', 'assumption', 'D11.2.1', 'nflverse injury reports + weekly rosters 2021-2024, regular season: missed-game episodes (Out/Doubtful or injured reserve) starting weeks 2-8 that last 10+ weeks, by report region, times 1.7571 so the share of all such episodes (22.5%, unlisted IR included) is kept; computed (scripts/research/nflverse-injury-burden.py, .out.json long10.byRegion.scaled; all_other takes shareAll). 1 of 3 (one data lineage, NFL public reports)'],
  // Length of a long injury on a region with no severe catalogue row. In-season data only show that 79% of 10+ week episodes
  // started in weeks 2-4 run to the season's end (same computation); how long they last past it is not observable there. OWED.
  ['long.minDays', 70, 28, 365, 'days', 'assumption', 'D11.2.1', 'Ten weeks: the long threshold of the share above (computed, 1 of 3)'],
  ['long.maxDays', 140, 28, 730, 'days', 'assumption', 'D11.2.1', 'Twenty weeks, past a regular season from any start. No source read for the length past the season: owed (research/injury-spread)'],
];

export const PARAMS: ParamFile = {
  module: MODULE,
  version: '1',
  params: ROWS.map(([name, value, min, max, unit, basis, leaf, constrainedBy]): TuningParam => ({
    name: `${MODULE}.${name}`, value, min, max, unit, belongsTo: MODULE, basis, leaf, constrainedBy, status: 'starting',
  })),
};

const BY_NAME = new Map<string, number>(PARAMS.params.map((p) => [p.name.slice(MODULE.length + 1), p.value]));

/** Reads a health binding constant by short name. Throws on an unknown name. */
export function param(name: string): number {
  const v = BY_NAME.get(name);
  if (v === undefined) throw new Error(`unknown world health parameter ${name}`);
  return v;
}
