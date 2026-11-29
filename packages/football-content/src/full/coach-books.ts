// A coach's own playbook (F14.1.1 rule 2 and AI use, K2.1.2, G3): "every AI coordinator and head coach holds one
// system per side, drawn from the shipped families with generated variations". Marlon 2026-11-29 12:27 UTC: "Each
// head coach should have their own plays made/used in their playbooks just like real life."
//
// How a book is made, in order:
// 1. Start from the level's starter book (the menus every staff could install).
// 2. Family lean: sourced multipliers inside menus (a wide zone offense runs outside zone 1.69 times the league)
//    and on whole call kinds (an Air Raid throws 0.71 of its plays, a flexbone 0.17; kindWeights on the book).
// 3. His own taste: each entry re-weighted by the measured coach-to-coach spread, then his offensive book cut to
//    the size real staffs carry (about 30 core plays a week; an Air Raid 20; a flexbone's eight plays make 78% of
//    its snaps). Core plays are never cut. A few plays become his pets, called as often as real favourites are.
// 4. His coaching tree: plays his mentors' books held that his lacks come back at the measured tree carry rate,
//    and a mentor's pet plays are carried on (K2.5.2 mentor systems).
// The same person, mentors and seed give the same book on every machine (stream keyed by the caller). Content is
// data (P1.1.1): no clock, no platform random.
// Every number below is read from a fact row in coach-book-facts.json (Marlon 2026-11-29: "Get sourced percentages
// then", "No source means find the source"). Status is computed from each row's sources (Q6.1.2), never typed.
import { FactFile, computeStatus, type FactRow, type RandomStream } from '@gm/schema';
import type { Basis } from '../starter/types.ts';
import type { BookEntry, StarterBook } from './books.ts';
import factsJson from './coach-book-facts.json' with { type: 'json' };

export const COACH_BOOK_FACTS: readonly FactRow[] = FactFile.parse(factsJson).rows;
const FACT_BY_ID = new Map(COACH_BOOK_FACTS.map((r) => [r.id, r] as const));
export function coachBookFact(id: string): FactRow {
  const r = FACT_BY_ID.get(id);
  if (r === undefined) throw new Error(`coach-books: unknown fact ${id}`);
  return r;
}
const fv = (id: string): number => {
  const v = coachBookFact(id).value;
  if (typeof v !== 'number') throw new Error(`coach-books: fact ${id} has no number`);
  return v;
};
/** Basis rows have no Unverified word; a row with no read source is shown as an Assumption (flagged either way). */
const basisStatus = (st: ReturnType<typeof computeStatus>): Basis['status'] => (st === 'Unverified' ? 'Assumption' : st);
const factBasis = (id: string): Basis => ({ claim: coachBookFact(id).statement, status: basisStatus(computeStatus(coachBookFact(id))), sources: [id] });

/** FBS dropback share 2022-2025 (F-measured-rate-0318, register in facts/measured-rate.json): the college baseline the
 *  family pass shares are divided by. */
const FBS_PASS = 0.4977;
const FBS_PASS_FACT = 'F-measured-rate-0318';

/** A sourced multiplier on some plays or calls inside their menus, or on a whole call kind. */
export interface Lean {
  readonly x: number;
  /** The fact row the multiplier is read from. */
  readonly fact: string;
}
export interface IdLean extends Lean { readonly ids: readonly string[] }

/** What a family does to a book (F14.2, F14.3), every size from a fact row. */
export interface FamilyLean {
  /** The family's concept list as F14 states it, mapped onto the game's plays: never cut from his book. */
  readonly core: readonly string[];
  /** Multipliers inside menus (a run concept inside the run menu, a pressure inside a coverage menu). */
  readonly leans: readonly IdLean[];
  /** Multipliers on whole call kinds (offense kinds or coverage families): how often he picks that menu at all. */
  readonly kinds: Readonly<Record<string, Lean>>;
  /** Non-situational offensive plays his book carries; the rest are cut. Omitted: no cut (no source for a count). */
  readonly bookSize?: Lean;
  readonly basis: Basis;
}

/** Book-making sizes, each read from a fact row (COACH_BOOK_FACTS). */
export const COACH_BOOK_PARAMS = {
  /** A weekly game plan is built around about 30 core plays (F-playbook-0014, Verified). */
  bookSize: fv('F-playbook-0014'),
  /** At least two calls per situation (F-playbook-0023): every menu keeps two `any` entries (or all it had). */
  minPerMenu: fv('F-playbook-0023'),
  /** Coach-to-coach relative spread of concept rates (F-playbook-0017): his weight on each kept entry is times
   *  (1 + sd z), held within three standard deviations (no transcendental math in core). */
  tasteSd: fv('F-playbook-0017'),
  tasteMin: 1 - 3 * fv('F-playbook-0017'),
  tasteMax: 1 + 3 * fv('F-playbook-0017'),
  /** Pet plays: Navy's top four plays carry its offense (F-playbook-0013); a favourite run is called 1.63 times the
   *  league rate (F-playbook-0004); one coverage carries a one-high defense, 74.7% vs 31.0% (2.41, F-playbook-0018). */
  petsOffense: 4,
  petsDefense: 1,
  petOffense: fv('F-playbook-0004'),
  petDefense: 74.7 / 31.0,
  /** Tree carry-over: six of seven outside-zone-heavy offenses had Mike Shanahan ties (F-playbook-0022). */
  mentorReturn: fv('F-playbook-0022'),
} as const;

export const COACH_BOOK_BASIS: readonly Basis[] = [
  { claim: 'Every AI coordinator and head coach holds one system per side, drawn from the shipped families with generated variations', status: 'Rulebook only', sources: ['bible F14.1.1'] },
  ...['F-playbook-0013', 'F-playbook-0004', 'F-playbook-0014', 'F-playbook-0017', 'F-playbook-0018', 'F-playbook-0022', 'F-playbook-0023'].map(factBasis),
  { claim: `Family pass shares are divided by the FBS dropback share ${FBS_PASS} (${FBS_PASS_FACT})`, status: '1 of 3', sources: [FBS_PASS_FACT] },
  // The starter defensive menus hold 34 calls, inside the published 25 to 70 (F-playbook-0026), so no cut is applied.
  { claim: `Defensive books are not cut: the starter defensive menus (34 calls) already sit inside the published game-plan range. ${coachBookFact('F-playbook-0026').statement}`, status: basisStatus(computeStatus(coachBookFact('F-playbook-0026'))), sources: ['F-playbook-0026'] },
];

const PASS_KINDS = ['quick_pass', 'dropback_pass', 'play_action', 'movement_pass', 'screen', 'rpo'] as const;
/** Run and pass kind leans from a family's pass share against the FBS share. */
function shareKinds(passShare: number, fact: string): Record<string, Lean> {
  const out: Record<string, Lean> = { run: { x: (1 - passShare) / (1 - FBS_PASS), fact } };
  for (const k of PASS_KINDS) out[k] = { x: passShare / FBS_PASS, fact };
  return out;
}

/** Family leans. Core lists are each family's concept list as F14 states it; every multiplier is a fact row. */
export const FAMILY_LEAN: Readonly<Record<string, FamilyLean>> = {
  'family.off.air-raid': {
    core: ['pass_mesh', 'quick_stick', 'pass_y_cross', 'pass_shallow_cross', 'dropback_four_verticals', 'screen_bubble', 'screen_now'],
    leans: [],
    kinds: shareKinds(fv('F-playbook-0009'), 'F-playbook-0009'),
    bookSize: { x: fv('F-playbook-0015'), fact: 'F-playbook-0015' },
    basis: factBasis('F-playbook-0009'),
  },
  'family.off.wide-zone-play-action': {
    core: ['run_wide_zone_right', 'movement_boot_flood', 'movement_naked_boot', 'play_action_deep_cross', 'pa_pop_pass'],
    leans: [{ ids: ['run_wide_zone_right'], x: fv('F-playbook-0003'), fact: 'F-playbook-0003' }],
    kinds: { play_action: { x: fv('F-playbook-0002'), fact: 'F-playbook-0002' }, rpo: { x: fv('F-playbook-0007'), fact: 'F-playbook-0007' } },
    basis: factBasis('F-playbook-0003'),
  },
  'family.off.pro-style': {
    core: ['run_power_right', 'run_counter_right', 'run_duo_right', 'play_action_deep_cross', 'pass_dagger'],
    leans: [{ ids: ['run_inside_zone_right', 'run_duo_right'], x: fv('F-playbook-0004'), fact: 'F-playbook-0004' }, { ids: ['run_wide_zone_right'], x: fv('F-playbook-0005'), fact: 'F-playbook-0005' }],
    kinds: {},
    basis: factBasis('F-playbook-0005'),
  },
  'family.off.power-spread': {
    core: ['run_power_right', 'run_counter_right', 'run_duo_right', 'rpo_zone_bubble'],
    leans: [],
    kinds: shareKinds(fv('F-playbook-0012'), 'F-playbook-0012'),
    basis: factBasis('F-playbook-0012'),
  },
  'family.off.tempo-spread': {
    core: ['run_inside_zone_right', 'run_split_zone_right', 'rpo_zone_bubble', 'rpo_glance', 'rpo_stick', 'screen_bubble', 'screen_tunnel'],
    leans: [],
    kinds: shareKinds(fv('F-playbook-0011'), 'F-playbook-0011'),
    basis: factBasis('F-playbook-0011'),
  },
  'family.off.spread-option': {
    core: ['run_inside_zone_right', 'run_split_zone_right', 'rpo_zone_bubble', 'rpo_glance'],
    leans: [],
    kinds: shareKinds(fv('F-playbook-0011'), 'F-playbook-0011'),
    basis: factBasis('F-playbook-0011'),
  },
  'family.off.triple-option': {
    core: ['run_dart_right', 'run_iso_right', 'run_power_right', 'play_action_deep_cross'],
    leans: [],
    kinds: shareKinds(fv('F-playbook-0010'), 'F-playbook-0010'),
    bookSize: { x: fv('F-playbook-0013'), fact: 'F-playbook-0013' },
    basis: factBasis('F-playbook-0010'),
  },
  'family.off.pro-passing': {
    core: ['pass_curl_flat', 'pass_shallow_cross', 'pass_y_cross', 'pass_dagger', 'quick_stick', 'pass_snag'],
    leans: [],
    // Kansas City under Andy Reid: screens 0.125 vs 0.092 of passes, play action 0.180 vs 0.213 (F-playbook-0008).
    kinds: { screen: { x: fv('F-playbook-0008'), fact: 'F-playbook-0008' }, play_action: { x: 0.180 / 0.213, fact: 'F-playbook-0008' } },
    basis: factBasis('F-playbook-0008'),
  },
  'family.off.spread-rpo': {
    core: ['rpo_zone_bubble', 'rpo_glance', 'rpo_stick', 'run_inside_zone_right', 'screen_bubble'],
    leans: [],
    kinds: { rpo: { x: fv('F-playbook-0006'), fact: 'F-playbook-0006' } },
    basis: factBasis('F-playbook-0006'),
  },
  'family.def.four-down-one-high': {
    core: ['def_cover3_sky', 'def_cover3_match', 'def_nickel_cover3', 'def_cover1_man_free', 'def_cover1_robber'],
    leans: [],
    kinds: { cover3: { x: fv('F-playbook-0018'), fact: 'F-playbook-0018' } },
    basis: factBasis('F-playbook-0018'),
  },
  'family.def.two-high-split-field': {
    core: ['def_cover4_quarters', 'def_nickel_cover4', 'def_cover4_palms', 'def_cover6_qqh', 'def_creeper_field_edge'],
    leans: [],
    kinds: { cover4: { x: fv('F-playbook-0019'), fact: 'F-playbook-0019' }, cover6: { x: fv('F-playbook-0019'), fact: 'F-playbook-0019' } },
    basis: factBasis('F-playbook-0019'),
  },
  'family.def.odd-front': {
    core: ['def_34_cover3', 'def_cover3_fire_zone', 'def_cover3_fire_zone_weak', 'def_cover3_fire3_sim'],
    // Zone pressure (Minnesota under Brian Flores: most zone, most five-man pressure, F-playbook-0021).
    leans: [{ ids: ['def_cover3_fire_zone', 'def_cover3_fire_zone_weak', 'def_cover3_fire3_sim', 'def_sim_mug_cover3'], x: fv('F-playbook-0021'), fact: 'F-playbook-0021' }],
    kinds: {},
    basis: factBasis('F-playbook-0021'),
  },
  'family.def.pressure-man': {
    core: ['def_cover1_five_man', 'def_cover1_slot_blitz', 'def_cover0_six_man', 'def_sim_mug_cover1_rat'],
    leans: [{ ids: ['def_cover1_five_man', 'def_cover1_slot_blitz', 'def_sim_mug_cover1_rat'], x: fv('F-playbook-0021'), fact: 'F-playbook-0021' }],
    kinds: { cover1: { x: fv('F-playbook-0020'), fact: 'F-playbook-0020' }, cover0: { x: fv('F-playbook-0021'), fact: 'F-playbook-0021' } },
    basis: factBasis('F-playbook-0020'),
  },
  'family.def.three-safety': {
    core: ['def_cover3_match', 'def_cover4_quarters', 'def_cover3_cloud', 'def_creeper_safety_insert'],
    // Three-safety defenses lean on no single coverage (four coverages at 60+ early-down snaps each, F-playbook-0024),
    // so the family takes no coverage lean; its core spans Cover 3, Quarters, Cloud and a safety creeper.
    leans: [],
    kinds: {},
    basis: factBasis('F-playbook-0024'),
  },
};

/** A coach's book: a starter book's shape plus who owns it, what made it, and his pet plays. */
export interface CoachBook extends StarterBook {
  readonly ownerPersonId: number;
  readonly offenseFamily: string;
  readonly defenseFamily: string;
  /** Plays and calls he goes back to most (ids). His staff and his opponents' film see these again and again. */
  readonly pets: readonly string[];
  /** Multipliers on how often he picks each call kind (offense kinds and coverage families), from his families'
   *  sourced rates; 1 where no row moves it. The caller applies them when it chooses a menu. */
  readonly kindWeights: Readonly<Record<string, number>>;
}

export interface CoachBookInput {
  readonly personId: number;
  readonly offenseFamily: string;
  readonly defenseFamily: string;
  /** The starter book of the level he coaches at (STARTER_BOOK_BY_LEVEL). */
  readonly base: StarterBook;
  /** Books of the coaches he worked under, closest first (his coaching tree). */
  readonly mentors?: readonly CoachBook[];
  /** A stream keyed by this person alone (the caller's job), so his book never depends on draw order elsewhere. */
  readonly stream: RandomStream;
}

type Menus = Readonly<Partial<Record<string, readonly BookEntry[]>>>;
const isAny = (e: BookEntry): boolean => (e.when ?? 'any') === 'any';

function lean(entries: readonly BookEntry[], l: FamilyLean | undefined): BookEntry[] {
  return entries.map((e) => {
    let w = e.weight;
    for (const g of l?.leans ?? []) if (g.ids.includes(e.id)) w *= g.x;
    return { ...e, weight: w };
  });
}

/** His own weight on every entry: times (1 + sd z), held within three SDs. One draw per entry, in menu order. */
function taste(m: Record<string, BookEntry[]>, s: RandomStream): Record<string, BookEntry[]> {
  const P = COACH_BOOK_PARAMS;
  const out: Record<string, BookEntry[]> = {};
  for (const k of Object.keys(m).sort()) out[k] = m[k]!.map((e) => ({ ...e, weight: e.weight * Math.min(P.tasteMax, Math.max(P.tasteMin, 1 + P.tasteSd * s.normal())) }));
  return out;
}

/** Cut non-core `any` entries, lowest draw first, until the book holds `size` distinct `any` plays. Situational
 *  entries are never cut (a staff always has a goal-line call) and every menu keeps `minPerMenu` `any` entries. */
function cutToSize(m: Record<string, BookEntry[]>, size: number, core: readonly string[], s: RandomStream): Record<string, BookEntry[]> {
  const P = COACH_BOOK_PARAMS;
  const keys = Object.keys(m).sort();
  // One draw per entry in menu order, cut or not, so one entry's fate never shifts another's draw.
  const cand: { key: string; id: string; u: number }[] = [];
  for (const k of keys) for (const e of m[k]!) { const u = s.uniform(); if (isAny(e) && !core.includes(e.id)) cand.push({ key: k, id: e.id, u }); }
  cand.sort((a, b) => a.u - b.u || (a.key < b.key ? -1 : a.key > b.key ? 1 : a.id < b.id ? -1 : 1));
  const cut = new Set<string>();
  const kept = (k: string): BookEntry[] => m[k]!.filter((e) => !cut.has(`${k}|${e.id}`));
  const distinct = (): number => new Set(keys.flatMap((k) => kept(k).filter(isAny).map((e) => e.id))).size;
  for (const c of cand) {
    if (distinct() <= size) break;
    const floor = Math.min(P.minPerMenu, m[c.key]!.filter(isAny).length);
    if (kept(c.key).filter(isAny).length <= floor) continue;
    cut.add(`${c.key}|${c.id}`);
  }
  const out: Record<string, BookEntry[]> = {};
  for (const k of keys) out[k] = kept(k);
  return out;
}

function mapMenus(m: Menus, fn: (key: string, entries: readonly BookEntry[]) => BookEntry[]): Record<string, BookEntry[]> {
  const out: Record<string, BookEntry[]> = {};
  for (const k of Object.keys(m).sort()) { const v = m[k]; if (v !== undefined) out[k] = fn(k, v); }
  return out;
}

/** Pick `n` distinct `any` entries as pets, by weight, from the given menus. */
function pickPets(menus: readonly (readonly BookEntry[])[], n: number, s: RandomStream): string[] {
  const pool = new Map<string, number>();
  for (const menu of menus) for (const e of menu) if (isAny(e)) pool.set(e.id, Math.max(pool.get(e.id) ?? 0, e.weight));
  const ids = [...pool.keys()].sort();
  const pets: string[] = [];
  for (let k = 0; k < n && ids.length > 0; k++) {
    const weights = ids.map((id) => pool.get(id)!);
    const total = weights.reduce((a, b) => a + b, 0);
    let x = s.uniform() * total;
    let at = ids.length - 1;
    for (let i = 0; i < ids.length; i++) { x -= weights[i]!; if (x < 0) { at = i; break; } }
    pets.push(ids[at]!);
    ids.splice(at, 1);
  }
  return pets;
}

/** Mentor carry-over: missing plays from a mentor's same menu may return. */
function carry(key: string, mine: readonly BookEntry[], mentorMenus: readonly Menus[], base: Menus, s: RandomStream): BookEntry[] {
  const P = COACH_BOOK_PARAMS;
  const have = new Set(mine.map((e) => e.id));
  const out = [...mine];
  for (const m of mentorMenus) {
    for (const e of m[key] ?? []) {
      const u = s.uniform();
      if (have.has(e.id) || u >= P.mentorReturn) continue;
      const original = (base[key] ?? []).find((b) => b.id === e.id);
      out.push(original ?? e);
      have.add(e.id);
    }
  }
  return out;
}

const boost = (menus: Record<string, BookEntry[]>, ids: ReadonlySet<string>, k: number): void => {
  for (const key of Object.keys(menus)) menus[key] = menus[key]!.map((e) => (ids.has(e.id) ? { ...e, weight: e.weight * k } : e));
};

/** Build one coach's book (see the header). Pure: same input, same book. */
export function coachBook(input: CoachBookInput): CoachBook {
  const P = COACH_BOOK_PARAMS;
  const s = input.stream;
  const offF = FAMILY_LEAN[input.offenseFamily];
  const defF = FAMILY_LEAN[input.defenseFamily];
  const mentors = input.mentors ?? [];
  const baseOff: Menus = { ...input.base.offense, runMiddle: input.base.runMiddle };

  let offense = cutToSize(taste(mapMenus(baseOff, (_k, e) => lean(e, offF)), s), offF?.bookSize?.x ?? P.bookSize, offF?.core ?? [], s);
  let defense = taste(mapMenus(input.base.defense, (_k, e) => lean(e, defF)), s);
  if (mentors.length > 0) {
    offense = mapMenus(offense, (k, e) => carry(k, e, mentors.map((m) => ({ ...m.offense, runMiddle: m.runMiddle })), baseOff, s));
    defense = mapMenus(defense, (k, e) => carry(k, e, mentors.map((m) => m.defense), input.base.defense, s));
    // A protege runs his mentor's pet plays the way the mentor did (F-playbook-0022 tree carry-over).
    const inherited = new Set(mentors.flatMap((m) => m.pets));
    boost(offense, inherited, P.petOffense);
    boost(defense, inherited, P.petDefense);
  }
  const offPets = pickPets(Object.values(offense), P.petsOffense, s);
  const defPets = pickPets(Object.values(defense), P.petsDefense, s);
  boost(offense, new Set(offPets), P.petOffense);
  boost(defense, new Set(defPets), P.petDefense);

  const kindWeights: Record<string, number> = {};
  for (const l of [offF, defF]) for (const [k, v] of Object.entries(l?.kinds ?? {})) kindWeights[k] = (kindWeights[k] ?? 1) * v.x;

  const { runMiddle, ...offenseKinds } = offense;
  const familyBasis = [offF, defF].flatMap((l) => (l === undefined ? [] : [l.basis]));
  return {
    id: `coach.${input.personId}`,
    name: `Coach ${input.personId}'s book`,
    offense: offenseKinds as StarterBook['offense'],
    runMiddle: runMiddle ?? [...input.base.runMiddle],
    defense: defense as StarterBook['defense'],
    basis: [...input.base.basis, ...COACH_BOOK_BASIS, ...familyBasis],
    ownerPersonId: input.personId,
    offenseFamily: input.offenseFamily,
    defenseFamily: input.defenseFamily,
    pets: [...offPets, ...defPets],
    kindWeights,
  };
}

/** Every play and call id in a book, sorted (what a new assistant has to learn: league/knowledge items). */
export function bookIds(book: StarterBook): readonly string[] {
  const ids = new Set<string>();
  for (const m of [...Object.values(book.offense), book.runMiddle, ...Object.values(book.defense)]) for (const e of m ?? []) ids.add(e.id);
  return [...ids].sort();
}

/** True when a book holds this play or call id: a caller may only call what is in the book he works in. */
export function bookHas(book: StarterBook, id: string): boolean {
  return bookIds(book).includes(id);
}
