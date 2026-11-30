// The standard units of a career's depth chart (M2.1.1, M2.2.1, M2.4.1; F1 personnel groups, F12 special teams
// units), and the staff's opening chart over a club's roster. Units and jobs are content: the depth module never
// names a job itself (league depth/types.ts). Job labels use the engine's slot names where one exists (LT, QB, X,
// LDE, MIKE, LS, R1, KR ...) so the played game places each starter in his own spot (play/seat-depth.ts).
//
// Each career club now gets its own units from its callers' systems (`schemeUnitDefs` below, sourced usage in
// football-content full/scheme-units.ts). STANDARD_UNITS stays as the fallback for a club nobody coaches.
// FALLBACK ASSUMPTION (A5.2.1): every club installs 11 personnel as its base
// offense with 12 and 21 packages, a 4-3 base defense with nickel (against 11 and 10 personnel, M2.2.1 rule 3) and
// dime (third and 7 or more) packages, and the six core special teams units of M2.4.1 rule 2 (kickoff, kickoff
// return, punt, punt return, field goal and try, field goal block). These are system jobs (M2.1.1 rule 1), not rule
// values, so no rule fact backs them; the play designer's own packages are not read here yet.
import { depth } from '@gm/league';
import { full } from '@gm/football-content';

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
    jobs: [j('P', 'p', { stExempt: true }), j('LS', 'ls', { stExempt: true, emergency: 'long_snapper' }), j('PP', 'rb'), j('PLG', 'ol', { stExempt: true }), j('PRG', 'ol', { stExempt: true }),
      j('PLT', 'ol'), j('PRT', 'ol'), j('LW', 'rb'), j('RW', 'rb'), j('G1', 'db'), j('G2', 'wr')],
  },
  { unitId: 'st:punt_return', core: true, load: 'other', jobs: [...RETURN_FRONT(10, ['db', 'lb', 'wr', 'rb']), j('PR', 'wr', { stExempt: true })] },
  {
    unitId: 'st:field_goal', core: true, load: 'kicking',
    jobs: [j('K', 'k', { emergency: 'kicker' }), j('H', 'p', { emergency: 'holder' }), j('LS', 'ls', { emergency: 'long_snapper' }), j('LT', 'ol', { stExempt: true }), j('LG', 'ol', { stExempt: true }),
      j('RG', 'ol', { stExempt: true }), j('RT', 'ol', { stExempt: true }), j('LE', 'te'), j('RE', 'te'), j('LW', 'te'), j('RW', 'rb')],
  },
  { unitId: 'st:field_goal_block', core: true, load: 'other', jobs: RETURN_FRONT(11, ['dl', 'dl', 'lb', 'db']) },
];

/** Position groups of the player catalogue's positions (people PROFILE_POSITIONS). */
const GROUP_OF: Readonly<Record<string, G>> = {
  QB: 'qb', RB: 'rb', FB: 'rb', WR: 'wr', TE: 'te', OT: 'ol', IOL: 'ol', OL: 'ol', G: 'ol', C: 'ol', T: 'ol',
  DT: 'dl', EDGE: 'dl', DE: 'dl', DL: 'dl', NT: 'dl', LB: 'lb', ILB: 'lb', OLB: 'lb', CB: 'db', S: 'db', FS: 'db', SS: 'db', DB: 'db', K: 'k', P: 'p', LS: 'ls',
};
export function groupOfPosition(position: string): G | undefined { return GROUP_OF[position.toUpperCase()]; }

/**
 * Punt and field goal jobs (ASSUMPTION, A5.2.1, the world's own kick units: world season/gameday/lineup.ts). The
 * engine checks the scrimmage-kick formation's numbers (B4.2.1 item 4): the four men beside the snapper are linemen
 * of either side (ineligible numbers), the ends and backs wear eligible numbers, so never a linebacker. Before this
 * the chart's punt line had two tight ends and its backs were linebackers; with the world's kick units in their place
 * the staff-run seat game's mean margin went from -5.9 to -1.0 over 24 worlds (scripts/seat-blowout-probe.ts,
 * 2026-11-30, all-AI on the same worlds -1.1).
 */
const KICK_LINE = ['IOL', 'G', 'C', 'OT', 'T', 'DT', 'NT', 'DE', 'EDGE'];
const KICK_BACK = ['FB', 'RB', 'TE', 'SS', 'FS', 'S', 'CB', 'WR'];
const KICK_JOBS: Readonly<Record<string, readonly string[]>> = {
  PLT: KICK_LINE, PRT: KICK_LINE, PP: KICK_BACK, LW: KICK_BACK, RW: KICK_BACK,
  G1: ['CB', 'WR', 'SS', 'FS', 'S', 'RB'], G2: ['WR', 'CB', 'SS', 'FS', 'S', 'RB'],
};

/**
 * Positions that best fill a job, best first; the job's group is the fallback. Each list names both spellings a
 * roster can carry: the player catalogue's (OT, IOL, EDGE, LB, S: people PROFILE_POSITIONS) and the world's game-day
 * positions (T, G, C, DE, NT, OLB, ILB, MLB, FS, SS). With only the catalogue's, a world club's opening chart put
 * centers at tackle, corners at safety and tackles at end, and its staff-run games were lost by about 25 points
 * (scripts/seat-blowout-probe.ts, 2026-11-30).
 */
const PREFER: Readonly<Record<string, readonly string[]>> = {
  LT: ['OT', 'T'], RT: ['OT', 'T'],
  LG: ['IOL', 'G', 'C', 'OT', 'T'], RG: ['IOL', 'G', 'C', 'OT', 'T'], C: ['IOL', 'C', 'G'], PLG: ['IOL', 'G', 'C', 'OT', 'T'], PRG: ['IOL', 'G', 'C', 'OT', 'T'],
  LDE: ['EDGE', 'DE', 'DT'], RDE: ['EDGE', 'DE', 'DT'], LDT: ['DT', 'NT', 'EDGE', 'DE'], RDT: ['DT', 'NT', 'EDGE', 'DE'], NT: ['NT', 'DT'],
  LOLB: ['EDGE', 'OLB', 'LB', 'DE'], ROLB: ['EDGE', 'OLB', 'LB', 'DE'],
  MIKE: ['LB', 'MLB', 'ILB', 'OLB'], WILL: ['LB', 'ILB', 'OLB', 'MLB'], SAM: ['LB', 'OLB', 'ILB', 'MLB'],
  LCB: ['CB'], RCB: ['CB'], NB: ['CB', 'S', 'FS', 'SS'], DB6: ['S', 'FS', 'SS', 'CB'], FS: ['S', 'FS', 'SS', 'CB'], SS: ['S', 'SS', 'FS', 'CB'], ROV: ['S', 'SS', 'FS', 'CB'],
  RB: ['RB'], FB: ['FB', 'RB', 'TE'], RB3: ['RB', 'FB'], F: ['TE'], Y: ['TE'], TE3: ['TE'], TE4: ['TE', 'OT', 'T'], H: ['P', 'QB'],
  X: ['WR'], Z: ['WR'], SLOT: ['WR'], W4: ['WR'], W5: ['WR', 'RB'],
  KR: ['WR', 'RB', 'CB'], PR: ['WR', 'CB', 'RB'],
  ...KICK_JOBS,
};

/**
 * Kickoff and kick return jobs (ASSUMPTION, A5.2.1, the world's own units: world season/gameday/lineup.ts kickPlan and
 * returnPlan). The return front's job names (R1 to R10) serve three units, so these preferences are per unit. Coverage
 * and the return front are linebackers and safeties first, the return's second level tight ends and backs, the man
 * in front of the returner a back. Before this the chart's lists cycled linebacker, tight end, back, receiver down the
 * front, so a receiver blocked at R5. With the world's preferences the staff-run seat game's mean margin over 48 worlds
 * is 0.0 against -3.4 for the all-AI game on the same worlds (it was -3.7 against -0.6 on the first 24 before;
 * scripts/seat-blowout-probe.ts 48 00000000c0ffee01, 2026-11-30). The paired difference's standard error is about 3
 * points, so the gap that is left is noise.
 */
const COVER = ['OLB', 'LB', 'ILB', 'MLB', 'SS', 'FS', 'S', 'CB', 'RB', 'FB', 'TE', 'WR'];
const WEDGE = ['TE', 'FB', 'ILB', 'LB', 'OLB'];
const UNIT_PREFER: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  'st:kickoff': Object.fromEntries(['L1', 'L2', 'L3', 'L4', 'L5', 'R1', 'R2', 'R3', 'R4', 'R5'].map((x) => [x, COVER])),
  'st:kick_return': {
    R1: COVER, R2: COVER, R3: COVER, R4: COVER, R5: COVER, R6: WEDGE, R7: WEDGE, R8: COVER, R9: COVER, R10: ['RB', 'WR', 'CB'],
  },
};

/**
 * Odd (3-4) front jobs where the four-man front's preference is wrong. A 3-4 end lines up over the tackle and is
 * the size of a 4-3 tackle (F8); the played game puts the left end inside (play/seat-depth.ts ODD_SLOT).
 */
const ODD_PREFER: Readonly<Record<string, readonly string[]>> = { LDE: ['DT', 'NT', 'DE', 'EDGE'] };

/** A roster player for the opening chart: position, and the staff's order of preference (higher first). */
export interface ChartPlayer { readonly personId: number; readonly position: string; readonly rank: number }

const BACKUPS = 2;

// ---- Each team's own units, from its callers' systems (football-content full/scheme-units.ts) ----

const OL: J[] = [j('LT', 'ol'), j('LG', 'ol'), j('C', 'ol'), j('RG', 'ol'), j('RT', 'ol')];
const BACK_JOBS = ['RB', 'FB', 'RB3'] as const, TE_JOBS = ['Y', 'F', 'TE3', 'TE4'] as const, WR_JOBS = ['X', 'Z', 'SLOT', 'W4', 'W5'] as const;

/** The eleven jobs of a personnel grouping ('21': two backs, one tight end, two receivers). */
export function personnelJobs(code: string): J[] {
  const p = full.personnelParts(code);
  return [j('QB', 'qb'), ...BACK_JOBS.slice(0, p.backs).map((x) => j(x, 'rb')), ...WR_JOBS.slice(0, p.receivers).map((x) => j(x, 'wr')),
    ...TE_JOBS.slice(0, p.tightEnds).map((x) => j(x, 'te')), ...OL];
}

/** A package's jobs over its base: jobs the base lacks replace, in order, base jobs the package lacks (M2.2.1 rule 2). */
function packageOf(base: readonly J[], jobs: readonly J[]): J[] {
  const has = new Set(jobs.map((x) => x.job));
  const freed = base.filter((x) => !has.has(x.job)).map((x) => x.job);
  const inBase = new Set(base.map((x) => x.job));
  let i = 0;
  return jobs.map((x) => (inBase.has(x.job) ? x : { ...x, mapsTo: freed[i++]! }));
}

/** Every offensive personnel code (backs, tight ends; receivers the rest of five), split by receivers on the field. */
const ALL_CODES: string[] = [];
for (let b = 0; b <= 5; b++) for (let t = 0; b + t <= 5; t++) ALL_CODES.push(`${b}${t}`);
const SPREAD_CODES = ALL_CODES.filter((c) => full.personnelParts(c).receivers >= 3);
const HEAVY_CODES = ALL_CODES.filter((c) => full.personnelParts(c).receivers <= 2);

const ODD_BASE: J[] = [j('LDE', 'dl'), j('NT', 'dl'), j('RDE', 'dl'), j('LOLB', 'lb'), j('MIKE', 'lb'), j('WILL', 'lb'), j('ROLB', 'lb'), j('LCB', 'db'), j('RCB', 'db'), j('FS', 'db'), j('SS', 'db')];
const NICKEL_425: J[] = DEF_BASE.map((x) => (x.job === 'SAM' ? j('NB', 'db') : x));
const BASE_335: J[] = [j('LDE', 'dl'), j('NT', 'dl'), j('RDE', 'dl'), j('SAM', 'lb'), j('MIKE', 'lb'), j('WILL', 'lb'), j('LCB', 'db'), j('RCB', 'db'), j('FS', 'db'), j('SS', 'db'), j('ROV', 'db')];
const DIME_TRIGGER: depth.PackageTrigger = { downs: [3], minToGo: 7 };

/** A team's units and how often each was used by the real team-season its callers' usage was drawn from. */
export interface TeamUnits {
  readonly defs: readonly depth.UnitDef[];
  /** Unit id to its share of snaps (offense and defense units; special teams have none). */
  readonly usage: Readonly<Record<string, number>>;
  readonly offense: full.OffenseUnits;
  readonly defense: full.DefenseUnits;
}

const ST_UNITS = STANDARD_UNITS.filter((d) => depth.unitSide(d.unitId) === 'st');

/**
 * The depth chart units of a team whose offensive caller works with `off` and defensive caller with `def`: the base
 * offense is the most used grouping and every other grouping used a snap a game is a package; the defense has its
 * family's front as base and the packages its real profile used a snap a game. The six core special teams units
 * of M2.4.1 rule 2 are the same for every team.
 */
export function schemeUnitDefs(off: full.OffenseUnits, def: full.DefenseUnits): TeamUnits {
  const usage: Record<string, number> = {};
  const defs: depth.UnitDef[] = [];
  const [first, ...rest] = off.groupings;
  const baseCode = first?.personnel ?? '11';
  const baseJobs = personnelJobs(baseCode);
  defs.push({ unitId: `off:${baseCode}`, jobs: baseJobs });
  usage[`off:${baseCode}`] = first?.share ?? 1;
  for (const g of rest) { defs.push({ unitId: `off:${g.personnel}`, base: `off:${baseCode}`, jobs: packageOf(baseJobs, personnelJobs(g.personnel)) }); usage[`off:${g.personnel}`] = g.share; }

  const share = (k: full.DefensePackage) => def.packages.find((x) => x.pkg === k)?.share;
  const add = (unitId: string, k: full.DefensePackage, d: Omit<depth.UnitDef, 'unitId'>, always = false) => {
    const v = share(k);
    if (v === undefined && !always) return false;
    defs.push({ unitId, ...d }); usage[unitId] = v ?? 0; return true;
  };
  if (def.front === 'four' || def.front === 'odd') {
    const base = def.front === 'four' ? DEF_BASE : ODD_BASE;
    add('def:base', 'base', { jobs: base }, true);
    const nickelJobs = base.map((x) => (x.job === (def.front === 'four' ? 'SAM' : 'WILL') ? j('NB', 'db') : x));
    const hasNickel = add('def:nickel', 'nickel', { base: 'def:base', trigger: { personnel: SPREAD_CODES }, jobs: packageOf(base, nickelJobs) });
    const over = hasNickel ? nickelJobs : base;
    add('def:dime', 'dime', { base: hasNickel ? 'def:nickel' : 'def:base', trigger: DIME_TRIGGER, jobs: packageOf(over, over.map((x) => (x.job === 'MIKE' ? j('DB6', 'db') : x))) });
  } else {
    const base = def.front === 'nickel_base' ? NICKEL_425 : BASE_335;
    add('def:nickel', 'nickel', { jobs: base }, true);
    const heavy = def.front === 'nickel_base' ? base.map((x) => (x.job === 'NB' ? j('SAM', 'lb') : x)) : base.map((x) => (x.job === 'ROV' ? j('RDT', 'dl') : x));
    add('def:base', 'base', { base: 'def:nickel', trigger: { personnel: HEAVY_CODES }, jobs: packageOf(base, heavy) });
    const dimeFrom = def.front === 'nickel_base' ? 'MIKE' : 'SAM';
    add('def:dime', 'dime', { base: 'def:nickel', trigger: DIME_TRIGGER, jobs: packageOf(base, base.map((x) => (x.job === dimeFrom ? j('DB6', 'db') : x))) });
  }
  return { defs: [...defs, ...ST_UNITS], usage, offense: off, defense: def };
}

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
  const pick = (jobDef: depth.JobDef, used: Set<number>, avoid: ReadonlySet<number>, n: number, odd = false, unitId = ''): number[] => {
    const prefs = UNIT_PREFER[unitId]?.[jobDef.job] ?? (odd ? ODD_PREFER[jobDef.job] : undefined) ?? PREFER[jobDef.job] ?? [];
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
    const odd = d.jobs.some((x) => x.job === 'NT');
    for (const job of d.jobs) { lists[job.job] = pick(job, used, none, 1, odd); lists[job.job]!.forEach((id) => starters.add(id)); }
    for (const job of d.jobs) lists[job.job]!.push(...pick(job, used, none, BACKUPS, odd));
    units[d.unitId] = lists;
  }
  // Packages: only the jobs the package adds; a base starter at a package job would leave his own spot empty.
  for (const d of defs.filter((x) => x.base !== undefined && depth.unitSide(x.unitId) !== 'st')) {
    const base = depth.resolveUnit({ teamId, week, units, cascades: {}, emergency: {}, situational: {} }, defs, d.base!).lists;
    const onField = new Set(Object.entries(base).filter(([job]) => d.jobs.some((x) => x.job === job)).map(([, ids]) => ids[0]).filter((x): x is number => x !== undefined));
    // Starters across the package's own jobs first (two added tight ends are two different men), then backups.
    const lists: Record<string, number[]> = {};
    const added = d.jobs.filter((x) => x.mapsTo !== undefined);
    const used = new Set(onField);
    for (const job of added) lists[job.job] = pick(job, used, none, 1);
    const firsts = new Set([...onField, ...Object.values(lists).flat()]);
    for (const job of added) lists[job.job]!.push(...pick(job, new Set(firsts), none, BACKUPS));
    units[d.unitId] = lists;
  }
  // Special teams: backups before starters; one backup each.
  for (const d of defs.filter((x) => depth.unitSide(x.unitId) === 'st')) {
    const used = new Set<number>(), lists: Record<string, number[]> = {};
    for (const job of d.jobs) lists[job.job] = pick(job, used, job.stExempt ? none : starters, 1, false, d.unitId);
    for (const job of d.jobs) lists[job.job]!.push(...pick(job, used, starters, 1, false, d.unitId));
    units[d.unitId] = lists;
  }
  const at = (unitId: string, job: string, i: number) => units[unitId]?.[job]?.[i];
  const off = defs.find((x) => x.base === undefined && depth.unitSide(x.unitId) === 'off')?.unitId ?? 'off:11';
  const tightEnd = defs.find((x) => x.unitId === off)?.jobs.find((x) => x.group === 'te')?.job ?? 'Y';
  const emergency: Partial<Record<depth.EmergencyNeed, number>> = {};
  const set = (need: depth.EmergencyNeed, id: number | undefined) => { if (id !== undefined) emergency[need] = id; };
  set('quarterback', at(off, 'QB', 2) ?? at(off, 'QB', 1));
  set('holder', at(off, 'QB', 1));
  set('kicker', at('st:punt', 'P', 0));
  set('punter', at('st:kickoff', 'K', 0));
  set('long_snapper', at('st:punt', 'LS', 1) ?? at(off, tightEnd, 2));
  set('sixth_lineman', at(off, 'LT', 1));
  set('seventh_lineman', at(off, 'LG', 1));
  return { teamId, week, units, cascades: {}, emergency, situational: {} };
}
