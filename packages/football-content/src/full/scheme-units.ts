// Each team's personnel groupings and defensive packages, from its coaches' systems (M2.2.1, F1, F14.2, F14.3).
// Before this, every club installed the same 11/12/21 offense and 4-3 defense with nickel and dime (PR 418,
// flagged as an assumption). Now:
//
// 1. Which units a system has comes from its family. The defensive front is the family's own (F14.3.1 table,
//    F14.3.2): four-down families play a 4-3 base, the odd front a 3-4, the two-high split-field family a light
//    nickel (4-2-5) base, the three-safety family a 3-3-5; pressure man has "varied fronts", so its base front is
//    drawn from the real 2022 share of three- against four-down base fronts (F-personnel-0009).
// 2. How often each grouping and package is used is a REAL team-season, drawn for the caller from the 96 charted
//    pro team-seasons of 2022-2024 (personnel-profiles.json, F-personnel-0013). The draw is limited to the pool that
//    fits the family: fullback offenses (wide zone play action, F14.2.2 rule 1) draw team-seasons whose most used
//    grouping after 11 has two backs; the gap and heavy family (F14.2.2 rule 2) draws the heavier half of the rest
//    by 11 personnel share; the spread and pass families the lighter half. Defenses draw from all 96.
// 3. A grouping or package is its own depth chart unit only if the drawn team used it on at least one snap a game
//    (1 / F-personnel-0010 of snaps); the most used is the base.
// 4. College: no charted college team-seasons are public, so a college caller's pro profile is turned so the
//    league as a whole reaches the charted FBS shares (StatsBomb 2022 per-grouping table, with PFF and SIS):
//    each class (11, 12, 10, 20, empty, heavy 22/21/13) is scaled by FBS share over the pro league share of
//    that class in the 96 profiles (F-personnel-0012, -0014, -0015, -0019..-0021; light total -0011); other
//    groupings fill the rest.
// 5. The triple option flexbone draws a real academy offense: classic (Johnson) 30 personnel on every snap, Navy
//    2022 (a tight end on 22% of plays) or Army 2022 (56%) (F-personnel-0016..0018, SIS charting).
//
// Pure (P1.1.1): the caller passes streams keyed by its own person. Status is computed from each fact row's sources.
import { FactFile, computeStatus, type FactRow, type RandomStream } from '@gm/schema';
import type { Basis } from '../starter/types.ts';
import factsJson from './scheme-unit-facts.json' with { type: 'json' };
import profilesJson from './personnel-profiles.json' with { type: 'json' };

export const SCHEME_UNIT_FACTS: readonly FactRow[] = FactFile.parse(factsJson).rows;
const FACT_BY_ID = new Map(SCHEME_UNIT_FACTS.map((r) => [r.id, r] as const));
export function schemeUnitFact(id: string): FactRow {
  const r = FACT_BY_ID.get(id);
  if (r === undefined) throw new Error(`scheme-units: unknown fact ${id}`);
  return r;
}
const fv = (id: string): number => {
  const v = schemeUnitFact(id).value;
  if (typeof v !== 'number') throw new Error(`scheme-units: fact ${id} has no number`);
  return v;
};
const factBasis = (id: string): Basis => {
  const st = computeStatus(schemeUnitFact(id));
  return { claim: schemeUnitFact(id).statement, status: st === 'Unverified' ? 'Assumption' : st, sources: [id] };
};

/** One charted team-season: share of snaps by offensive personnel code (backs then tight ends) and defensive package. */
export interface PersonnelProfile {
  readonly team: string;
  readonly season: number;
  readonly offense: Readonly<Record<string, number>>;
  readonly defense: Readonly<Record<string, number>>;
}
export const PERSONNEL_PROFILES: readonly PersonnelProfile[] = (profilesJson as unknown as { profiles: PersonnelProfile[] }).profiles;

export type OffensePool = 'fullback' | 'tight_end' | 'spread' | 'flexbone';
export type FrontShape = 'four' | 'odd' | 'nickel_base' | 'three_safety';
export type DefensePackage = 'base' | 'nickel' | 'dime';

/** Offensive families (coach-ai population ids) to the pool of real profiles they draw from (F14.2). */
export const OFFENSE_POOL_OF_FAMILY: Readonly<Record<string, OffensePool>> = {
  'family.off.wide-zone-play-action': 'fullback',
  'family.off.pro-style': 'tight_end',
  'family.off.power-spread': 'tight_end',
  'family.off.pro-passing': 'spread',
  'family.off.spread-rpo': 'spread',
  'family.off.air-raid': 'spread',
  'family.off.tempo-spread': 'spread',
  'family.off.spread-option': 'spread',
  'family.off.triple-option': 'flexbone',
};

/** Defensive families to their base front (F14.3.1 table, F14.3.2); null: drawn (pressure man, "varied fronts"). */
export const FRONT_OF_FAMILY: Readonly<Record<string, FrontShape | null>> = {
  'family.def.four-down-one-high': 'four',
  'family.def.odd-front': 'odd',
  'family.def.two-high-split-field': 'nickel_base',
  'family.def.three-safety': 'three_safety',
  'family.def.pressure-man': null,
};

/** Personnel code: backs then tight ends ('11'); receivers are the rest of five. */
export function personnelParts(code: string): { backs: number; tightEnds: number; receivers: number } {
  const backs = Number(code[0]), tightEnds = Number(code[1]);
  return { backs, tightEnds, receivers: 5 - backs - tightEnds };
}

const isFullbackCode = (code: string) => personnelParts(code).backs >= 2;
const topAfter11 = (p: PersonnelProfile) => Object.entries(p.offense).filter(([k]) => k !== '11').sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];

/** The profiles of one offensive pool, in file order. */
export function offensePool(pool: OffensePool): readonly PersonnelProfile[] {
  if (pool === 'flexbone') return [];
  const fb = PERSONNEL_PROFILES.filter((p) => { const t = topAfter11(p); return t !== undefined && isFullbackCode(t); });
  if (pool === 'fullback') return fb;
  const rest = PERSONNEL_PROFILES.filter((p) => !fb.includes(p));
  const sorted = [...rest].map((p) => p.offense['11'] ?? 0).sort((a, b) => a - b);
  const median = sorted.length % 2 === 1 ? sorted[(sorted.length - 1) / 2]! : (sorted[sorted.length / 2 - 1]! + sorted[sorted.length / 2]!) / 2;
  return rest.filter((p) => (pool === 'spread' ? (p.offense['11'] ?? 0) >= median : (p.offense['11'] ?? 0) < median));
}

/** Snap share a grouping or package must reach to be its own unit: one snap a game. */
export const UNIT_FLOOR = 1 / fv('F-personnel-0010');
const ODD_FRONT_SHARE = fv('F-personnel-0009');

type CollegeClass = 'eleven' | 'twelve' | 'ten' | 'twenty' | 'empty' | 'heavy';
/** Which college class a grouping falls in (null: the rest, scaled to keep the total). */
function collegeClass(code: string): CollegeClass | null {
  if (code === '11') return 'eleven';
  if (code === '12') return 'twelve';
  if (code === '22' || code === '21' || code === '13') return 'heavy';
  if (code === '10') return 'ten';
  if (code === '20') return 'twenty';
  return personnelParts(code).backs === 0 ? 'empty' : null;
}
const COLLEGE_TARGET: Readonly<Record<CollegeClass, number>> = {
  eleven: fv('F-personnel-0014'), twelve: fv('F-personnel-0015'), ten: fv('F-personnel-0019'), twenty: fv('F-personnel-0020'),
  empty: fv('F-personnel-0021'), heavy: fv('F-personnel-0012'),
};
const CLASSES = Object.keys(COLLEGE_TARGET) as CollegeClass[];
/** Each class's share across the pro profiles (unweighted mean of team-seasons). */
const PRO_CLASS_SHARE: Readonly<Record<CollegeClass, number>> = (() => {
  const acc = Object.fromEntries(CLASSES.map((k) => [k, 0])) as Record<CollegeClass, number>;
  for (const p of PERSONNEL_PROFILES) {
    const t = Object.values(p.offense).reduce((a, b) => a + b, 0);
    for (const [c, v] of Object.entries(p.offense)) { const k = collegeClass(c); if (k !== null) acc[k] += v / t; }
  }
  for (const k of CLASSES) acc[k] /= PERSONNEL_PROFILES.length;
  return acc;
})();
/** Where a growing class's extra snaps go when the team never used that class. */
const CLASS_HOME: Readonly<Record<CollegeClass, string>> = { eleven: '11', twelve: '12', ten: '10', twenty: '20', empty: '01', heavy: '21' };

/**
 * A pro profile as a college staff would use it (rule 4). A class the FBS uses less than the pro league shrinks
 * by the ratio (FBS over pro); a class it uses more gains the difference in points, spread over the team's own
 * codes in that class, so a team that never used it still gets the college average and no team multiplies a
 * rare grouping into most of its snaps. Groupings outside the classes are scaled to keep the total.
 */
export function collegeOffense(raw: Readonly<Record<string, number>>): Record<string, number> {
  // Shares of the charted snaps (a profile leaves out unclassified snaps), turned, then put back on the profile's total.
  const total = Object.values(raw).reduce((a, b) => a + b, 0);
  if (total <= 0) return { ...raw };
  const offense = Object.fromEntries(Object.entries(raw).map(([c, v]) => [c, v / total]));
  const turned = turnToCollege(offense);
  return Object.fromEntries(Object.entries(turned).map(([c, v]) => [c, v * total]));
}

function turnToCollege(offense: Readonly<Record<string, number>>): Record<string, number> {
  const total = 1;
  const own = Object.fromEntries(CLASSES.map((k) => [k, 0])) as Record<CollegeClass, number>;
  let restTotal = 0;
  for (const [c, v] of Object.entries(offense)) { const k = collegeClass(c); if (k === null) restTotal += v; else own[k] += v; }
  const out: Record<string, number> = {};
  for (const k of CLASSES) {
    const target = COLLEGE_TARGET[k], pro = PRO_CLASS_SHARE[k];
    const codes = Object.entries(offense).filter(([c]) => collegeClass(c) === k);
    if (target <= pro) { for (const [c, v] of codes) out[c] = v * (target / pro); continue; }
    const extra = target - pro;
    if (own[k] > 0) for (const [c, v] of codes) out[c] = v + extra * (v / own[k]);
    else out[CLASS_HOME[k]] = extra;
  }
  const moved = Object.values(out).reduce((a, b) => a + b, 0);
  if (moved >= total || restTotal === 0) {
    const f = moved > 0 ? total / moved : 0;
    for (const c of Object.keys(out)) out[c] = out[c]! * f;
    for (const c of Object.keys(offense)) if (out[c] === undefined) out[c] = 0;
    return out;
  }
  const scale = (total - moved) / restTotal;
  for (const [c, v] of Object.entries(offense)) if (out[c] === undefined) out[c] = v * scale;
  return out;
}

/** How a level's staff uses a charted pro profile (a lookup, never a branch on the level word, P1.3.3). */
const OFFENSE_AT_LEVEL: Readonly<Record<'pro' | 'college', (o: Readonly<Record<string, number>>) => Record<string, number>>> = {
  pro: (o) => ({ ...o }),
  college: collegeOffense,
};
const LEVEL_FACTS: Readonly<Record<'pro' | 'college', readonly string[]>> = { pro: [], college: ['F-personnel-0011', 'F-personnel-0012', 'F-personnel-0014', 'F-personnel-0015', 'F-personnel-0019', 'F-personnel-0020', 'F-personnel-0021'] };

/** The charted academy flexbone offenses (rule 5): 30 personnel, plus 31 (one tight end for a receiver) where used. */
export const FLEXBONE_PROFILES: readonly { readonly label: string; readonly fact: string; readonly offense: Readonly<Record<string, number>> }[] = [
  { label: 'Classic flexbone', fact: 'F-personnel-0016', offense: { '30': fv('F-personnel-0016') } },
  { label: 'Navy 2022', fact: 'F-personnel-0017', offense: { '30': 1 - fv('F-personnel-0017'), '31': fv('F-personnel-0017') } },
  { label: 'Army 2022', fact: 'F-personnel-0018', offense: { '30': 1 - fv('F-personnel-0018'), '31': fv('F-personnel-0018') } },
];

export interface OffenseUnits {
  /** Groupings used at least one snap a game, most used first (the base). */
  readonly groupings: readonly { readonly personnel: string; readonly share: number }[];
  /** The real team-season the usage was drawn from ('SF 2023', 'Navy 2022'). */
  readonly profile: string;
  readonly basis: readonly Basis[];
}

export interface DefenseUnits {
  readonly front: FrontShape;
  /** Packages used at least one snap a game, most used first; base, nickel and dime by defensive backs (4, 5, 6+). */
  readonly packages: readonly { readonly pkg: DefensePackage; readonly share: number }[];
  readonly profile: string;
  readonly basis: readonly Basis[];
}

const label = (p: PersonnelProfile) => `${p.team} ${p.season}`;
const byShare = <T extends { share: number }>(a: T & { k: string }, b: T & { k: string }) => b.share - a.share || (a.k < b.k ? -1 : 1);

/** Groupings used at least a snap a game, most used first. */
function unitsOf(shares: Readonly<Record<string, number>>): { personnel: string; share: number }[] {
  return Object.entries(shares).filter(([c, v]) => /^\d\d$/.test(c) && personnelParts(c).receivers >= 0 && v >= UNIT_FLOOR)
    .map(([c, v]) => ({ k: c, personnel: c, share: Math.round(v * 10000) / 10000 })).sort(byShare).map(({ personnel, share }) => ({ personnel, share }));
}

/** The offensive groupings of a caller working in `family` at `level`. */
export function offenseUnits(family: string, level: 'pro' | 'college', s: RandomStream): OffenseUnits {
  const pool = OFFENSE_POOL_OF_FAMILY[family] ?? 'spread';
  if (pool === 'flexbone') {
    const f = FLEXBONE_PROFILES[s.int(0, FLEXBONE_PROFILES.length - 1)]!;
    return { groupings: unitsOf(f.offense), profile: f.label, basis: [factBasis(f.fact), factBasis('F-personnel-0016'), factBasis('F-personnel-0010')] };
  }
  const profiles = offensePool(pool);
  const p = profiles[s.int(0, profiles.length - 1)]!;
  const groupings = unitsOf(OFFENSE_AT_LEVEL[level](p.offense));
  const basis = [factBasis('F-personnel-0013'), factBasis('F-personnel-0010'), factBasis('F-personnel-0001'),
    ...(pool === 'fullback' ? [factBasis('F-personnel-0004')] : []),
    ...LEVEL_FACTS[level].map(factBasis),
    { claim: `Pool rule (design): ${pool} profiles${pool === 'fullback' ? ' have two backs in their most used grouping after 11' : ' split the rest at the median 11 share'}`, status: 'Assumption' as const, sources: ['F14.2.2'] }];
  return { groupings, profile: label(p), basis };
}

/** The defensive front and packages of a caller working in `family`. */
export function defenseUnits(family: string, s: RandomStream): DefenseUnits {
  const fixed = FRONT_OF_FAMILY[family];
  const front: FrontShape = fixed !== undefined && fixed !== null ? fixed : (s.uniform() < ODD_FRONT_SHARE ? 'odd' : 'four');
  const p = PERSONNEL_PROFILES[s.int(0, PERSONNEL_PROFILES.length - 1)]!;
  // Goal-line (fewer than four backs) snaps count with base.
  const share: Record<DefensePackage, number> = { base: (p.defense['base'] ?? 0) + (p.defense['heavy'] ?? 0), nickel: p.defense['nickel'] ?? 0, dime: p.defense['dime'] ?? 0 };
  const packages = (Object.keys(share) as DefensePackage[]).filter((k) => share[k] >= UNIT_FLOOR)
    .map((k) => ({ k, pkg: k, share: Math.round(share[k] * 10000) / 10000 })).sort(byShare).map(({ pkg, share: v }) => ({ pkg, share: v }));
  const basis = [factBasis('F-personnel-0013'), factBasis('F-personnel-0005'), factBasis('F-personnel-0006'), factBasis('F-personnel-0007'), factBasis('F-personnel-0008'),
    ...(fixed === null || fixed === undefined ? [factBasis('F-personnel-0009')] : [])];
  return { front, packages, profile: label(p), basis };
}
