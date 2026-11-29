// The standard units of a career's depth chart (M2.1.1, M2.2.1, M2.4.1; F1 personnel groups, F12 special teams
// units), and the staff's opening chart over a club's roster. Units and jobs are content: the depth module never
// names a job itself (league depth/types.ts). Job labels use the engine's slot names where one exists (LT, QB, X,
// LDE, MIKE, LS, R1, KR ...) so the played game places each starter in his own spot (play/seat-depth.ts).
//
// ASSUMPTION (A5.2.1), flagged until a scheme module supplies its own: every club installs 11 personnel as its base
// offense with 12 and 21 packages, a 4-3 base defense with nickel (against 11 and 10 personnel, M2.2.1 rule 3) and
// dime (third and 7 or more) packages, and the six core special teams units of M2.4.1 rule 2 (kickoff, kickoff
// return, punt, punt return, field goal and try, field goal block). These are system jobs (M2.1.1 rule 1), not rule
// values, so no rule fact backs them; the play designer's own packages are not read here yet.
import { depth } from '@gm/league';

type G = depth.PositionGroup;
type J = depth.JobDef;
const j = (job: string, group: G, extra: Partial<J> = {}): J => ({ job, group, ...extra });

const OFF_11: J[] = [j('QB', 'qb'), j('RB', 'rb'), j('X', 'wr'), j('Z', 'wr'), j('SLOT', 'wr'), j('Y', 'te'), j('LT', 'ol'), j('LG', 'ol'), j('C', 'ol'), j('RG', 'ol'), j('RT', 'ol')];
const swap = (jobs: readonly J[], from: string, to: J): J[] => jobs.map((x) => (x.job === from ? { ...to, mapsTo: from } : x));
const DEF_BASE: J[] = [j('LDE', 'dl'), j('LDT', 'dl'), j('RDT', 'dl'), j('RDE', 'dl'), j('SAM', 'lb'), j('MIKE', 'lb'), j('WILL', 'lb'), j('LCB', 'db'), j('RCB', 'db'), j('FS', 'db'), j('SS', 'db')];
const NICKEL = swap(DEF_BASE, 'SAM', j('NB', 'db'));
const RETURN_FRONT = (n: number, groups: readonly G[]): J[] => Array.from({ length: n }, (_, i) => j(`R${i + 1}`, groups[i % groups.length]!));

/** The standard units, base units first. */
export const STANDARD_UNITS: readonly depth.UnitDef[] = [
  { unitId: 'off:11', jobs: OFF_11 },
  { unitId: 'off:12', base: 'off:11', jobs: swap(OFF_11, 'SLOT', j('F', 'te')) },
  { unitId: 'off:21', base: 'off:11', jobs: swap(OFF_11, 'SLOT', j('FB', 'rb')) },
  { unitId: 'def:base', jobs: DEF_BASE },
  { unitId: 'def:nickel', base: 'def:base', trigger: { personnel: ['11', '10'] }, jobs: NICKEL },
  { unitId: 'def:dime', base: 'def:nickel', trigger: { downs: [3], minToGo: 7 }, jobs: swap(NICKEL, 'MIKE', j('DB6', 'db')) },
  {
    unitId: 'st:kickoff', core: true, load: 'coverage',
    jobs: [j('K', 'k', { stExempt: true }), j('L1', 'lb'), j('L2', 'db'), j('L3', 'lb'), j('L4', 'db'), j('L5', 'wr'), j('R1', 'lb'), j('R2', 'db'), j('R3', 'lb'), j('R4', 'db'), j('R5', 'rb')],
  },
  { unitId: 'st:kick_return', core: true, load: 'other', jobs: [...RETURN_FRONT(10, ['lb', 'te', 'db', 'rb', 'wr']), j('KR', 'wr', { stExempt: true })] },
  {
    unitId: 'st:punt', core: true, load: 'coverage',
    jobs: [j('P', 'p', { stExempt: true }), j('LS', 'ls', { stExempt: true, emergency: 'long_snapper' }), j('PP', 'lb'), j('PLG', 'ol', { stExempt: true }), j('PRG', 'ol', { stExempt: true }),
      j('PLT', 'te'), j('PRT', 'te'), j('LW', 'lb'), j('RW', 'lb'), j('G1', 'db'), j('G2', 'wr')],
  },
  { unitId: 'st:punt_return', core: true, load: 'other', jobs: [...RETURN_FRONT(10, ['db', 'lb', 'wr', 'rb']), j('PR', 'wr', { stExempt: true })] },
  {
    unitId: 'st:field_goal', core: true, load: 'kicking',
    jobs: [j('K', 'k', { emergency: 'kicker' }), j('H', 'p', { emergency: 'holder' }), j('LS', 'ls', { emergency: 'long_snapper' }), j('LT', 'ol', { stExempt: true }), j('LG', 'ol', { stExempt: true }),
      j('RG', 'ol', { stExempt: true }), j('RT', 'ol', { stExempt: true }), j('LE', 'te'), j('RE', 'te'), j('LW', 'te'), j('RW', 'lb')],
  },
  { unitId: 'st:field_goal_block', core: true, load: 'other', jobs: RETURN_FRONT(11, ['dl', 'dl', 'lb', 'db']) },
];

/** Position groups of the player catalogue's positions (people PROFILE_POSITIONS). */
const GROUP_OF: Readonly<Record<string, G>> = {
  QB: 'qb', RB: 'rb', FB: 'rb', WR: 'wr', TE: 'te', OT: 'ol', IOL: 'ol', OL: 'ol', G: 'ol', C: 'ol', T: 'ol',
  DT: 'dl', EDGE: 'dl', DE: 'dl', DL: 'dl', NT: 'dl', LB: 'lb', ILB: 'lb', OLB: 'lb', CB: 'db', S: 'db', FS: 'db', SS: 'db', DB: 'db', K: 'k', P: 'p', LS: 'ls',
};
export function groupOfPosition(position: string): G | undefined { return GROUP_OF[position.toUpperCase()]; }

/** Positions that best fill a job, best first; the job's group is the fallback. */
const PREFER: Readonly<Record<string, readonly string[]>> = {
  LT: ['OT'], RT: ['OT'], PLT: ['TE'], PRT: ['TE'], LG: ['IOL', 'OT'], RG: ['IOL', 'OT'], C: ['IOL'], PLG: ['IOL', 'OT'], PRG: ['IOL', 'OT'],
  LDE: ['EDGE', 'DT'], RDE: ['EDGE', 'DT'], LDT: ['DT', 'EDGE'], RDT: ['DT', 'EDGE'],
  LCB: ['CB'], RCB: ['CB'], NB: ['CB', 'S'], DB6: ['S', 'CB'], FS: ['S', 'CB'], SS: ['S', 'CB'],
  RB: ['RB'], FB: ['FB', 'RB', 'TE'], F: ['TE'], Y: ['TE'], H: ['P', 'QB'],
  KR: ['WR', 'RB', 'CB'], PR: ['WR', 'CB', 'RB'],
};

/** A roster player for the opening chart: position, and the staff's order of preference (higher first). */
export interface ChartPlayer { readonly personId: number; readonly position: string; readonly rank: number }

const BACKUPS = 2;

/**
 * The staff's opening chart (M2.1.1): each base job gets its best-ranked unused player of a preferred position, then
 * two backups; each package lists only its own jobs (the rest inherit, M2.2.1 rule 2). Special teams starters come
 * from the backups first (M2.4.1: the cap on starters' special teams load), specialists from their own position.
 * The emergency card names the third quarterback, the holder's backup and the two line backups (M2.1.3 rule 3).
 */
export function openingChart(teamId: number, week: number, players: readonly ChartPlayer[], defs: readonly depth.UnitDef[] = STANDARD_UNITS): depth.DepthChart {
  const ranked = [...players].sort((a, b) => b.rank - a.rank || a.personId - b.personId);
  const groupOf = (p: ChartPlayer) => groupOfPosition(p.position);
  const starters = new Set<number>();
  const pick = (jobDef: depth.JobDef, used: Set<number>, avoid: ReadonlySet<number>, n: number): number[] => {
    const prefs = PREFER[jobDef.job] ?? [];
    const order = (p: ChartPlayer) => { const i = prefs.indexOf(p.position.toUpperCase()); return i >= 0 ? i : groupOf(p) === jobDef.group ? prefs.length : prefs.length + 1; };
    const fit = ranked.filter((p) => !used.has(p.personId) && order(p) <= prefs.length);
    const pool = [...fit.filter((p) => !avoid.has(p.personId)), ...fit.filter((p) => avoid.has(p.personId))];
    pool.sort((a, b) => order(a) - order(b) || (avoid.has(a.personId) ? 1 : 0) - (avoid.has(b.personId) ? 1 : 0));
    const out = pool.slice(0, n).map((p) => p.personId);
    out.forEach((id) => used.add(id));
    return out;
  };
  const units: Record<string, Record<string, readonly number[]>> = {};
  const none = new Set<number>();
  // Offense and defense base units: starters first across the unit, then backups.
  for (const d of defs.filter((x) => x.base === undefined && depth.unitSide(x.unitId) !== 'st')) {
    const used = new Set<number>(), lists: Record<string, number[]> = {};
    for (const job of d.jobs) { lists[job.job] = pick(job, used, none, 1); lists[job.job]!.forEach((id) => starters.add(id)); }
    for (const job of d.jobs) lists[job.job]!.push(...pick(job, used, none, BACKUPS));
    units[d.unitId] = lists;
  }
  // Packages: only the jobs the package adds; a base starter at a package job would leave his own spot empty.
  for (const d of defs.filter((x) => x.base !== undefined && depth.unitSide(x.unitId) !== 'st')) {
    const base = depth.resolveUnit({ teamId, week, units, cascades: {}, emergency: {}, situational: {} }, defs, d.base!).lists;
    const onField = new Set(Object.entries(base).filter(([job]) => d.jobs.some((x) => x.job === job)).map(([, ids]) => ids[0]).filter((x): x is number => x !== undefined));
    const lists: Record<string, number[]> = {};
    for (const job of d.jobs.filter((x) => x.mapsTo !== undefined)) lists[job.job] = pick(job, new Set(onField), none, 1 + BACKUPS);
    units[d.unitId] = lists;
  }
  // Special teams: backups before starters; one backup each.
  for (const d of defs.filter((x) => depth.unitSide(x.unitId) === 'st')) {
    const used = new Set<number>(), lists: Record<string, number[]> = {};
    for (const job of d.jobs) lists[job.job] = pick(job, used, job.stExempt ? none : starters, 1);
    for (const job of d.jobs) lists[job.job]!.push(...pick(job, used, starters, 1));
    units[d.unitId] = lists;
  }
  const at = (unitId: string, job: string, i: number) => units[unitId]?.[job]?.[i];
  const emergency: Partial<Record<depth.EmergencyNeed, number>> = {};
  const set = (need: depth.EmergencyNeed, id: number | undefined) => { if (id !== undefined) emergency[need] = id; };
  set('quarterback', at('off:11', 'QB', 2) ?? at('off:11', 'QB', 1));
  set('holder', at('off:11', 'QB', 1));
  set('kicker', at('st:punt', 'P', 0));
  set('punter', at('st:kickoff', 'K', 0));
  set('long_snapper', at('st:punt', 'LS', 1) ?? at('off:11', 'Y', 2));
  set('sixth_lineman', at('off:11', 'LT', 1));
  set('seventh_lineman', at('off:11', 'LG', 1));
  return { teamId, week, units, cascades: {}, emergency, situational: {} };
}
