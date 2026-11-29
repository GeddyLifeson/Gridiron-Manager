// A coach's own playbook (F14.1.1 rule 2 and AI use, K2.1.2, G3): "every AI coordinator and head coach holds one
// system per side, drawn from the shipped families with generated variations". Marlon 2026-11-29 12:27 UTC: "Each
// head coach should have their own plays made/used in their playbooks just like real life."
//
// How a book is made, in order:
// 1. Start from the level's starter book (the menus every staff could install).
// 2. Family lean: the plays at the core of his offensive and defensive family are called more, plays the family
//    does not use are called less (FAMILY_LEAN, each row with its F14 basis).
// 3. His own taste: some non-core plays are cut from his book, the rest re-weighted, and a few become his pet
//    plays (called much more). Real books differ coach to coach inside one family; the sizes are Assumption.
// 4. His coaching tree: plays his mentors' books held that his lacks may come back, and a mentor's pet plays are
//    carried on (K2.5.2 mentor systems; F14.1.1 rule 2 "what he brings to a new staff").
// The same person, mentors and seed give the same book on every machine (stream keyed by the caller). Content is
// data (P1.1.1): no clock, no platform random.
import type { RandomStream } from '@gm/schema';
import type { Basis } from '../starter/types.ts';
import type { BookEntry, StarterBook } from './books.ts';

/** Within-menu multipliers by family id (the ids coach-ai's population draws, F14.2 and F14.3). */
export interface FamilyLean {
  /** Plays at the family's core: weight times `core`. */
  readonly core: readonly string[];
  /** Plays the family rarely uses: weight times `rare`. */
  readonly rare: readonly string[];
  readonly basis: Basis;
}

/** Book-making sizes. Every value is a design value (Assumption): no source counts plays per coach's book. */
export const COACH_BOOK_PARAMS = {
  core: 2.5,
  rare: 0.3,
  /** Chance a non-core, non-situational entry is cut from his book. */
  cutChance: 0.25,
  /** Every menu keeps at least this many `any` entries (or all it had, if fewer). */
  minPerMenu: 2,
  /** Spread of his own weight on each kept entry: times (1 + sd z), held between min and max (no transcendental math in core). */
  tasteSd: 0.35,
  tasteMin: 0.4,
  tasteMax: 2.5,
  /** Pet plays: how many on offense and defense, and their weight multiplier. */
  petsOffense: 3,
  petsDefense: 2,
  pet: 3,
  /** Mentor carry-over: chance a mentor's play missing from his book returns, and a mentor pet's multiplier. */
  mentorReturn: 0.5,
  mentorPet: 2,
} as const;

export const COACH_BOOK_BASIS: readonly Basis[] = [
  { claim: 'Every AI coordinator and head coach holds one system per side, drawn from the shipped families with generated variations', status: 'Rulebook only', sources: ['bible F14.1.1'] },
  { claim: 'Book sizes: cut chance, taste spread, pet plays and mentor carry-over are design values; no source counts plays per coach', status: 'Assumption', sources: [] },
];

const SF = 'research/scheme-sources/systems-and-families.md';

/** Family leans. Each core list is the family's concept list as F14 states it, mapped onto the plays the game has. */
export const FAMILY_LEAN: Readonly<Record<string, FamilyLean>> = {
  'family.off.air-raid': {
    core: ['pass_mesh', 'quick_stick', 'pass_y_cross', 'pass_shallow_cross', 'dropback_four_verticals', 'screen_bubble', 'screen_now'],
    rare: ['run_power_right', 'run_counter_right', 'run_wide_zone_right', 'movement_naked_boot', 'run_buck_sweep_right'],
    basis: { claim: 'Air raid: mesh, Y-stick, Y-cross, shallow, four verticals and fast screens repped until automatic, few runs (F14.2.3)', status: 'Verified', sources: [SF, 'SF-D', 'SF-W', 'SF-Y'] },
  },
  'family.off.wide-zone-play-action': {
    core: ['run_wide_zone_right', 'movement_boot_flood', 'movement_naked_boot', 'play_action_deep_cross', 'pa_pop_pass'],
    rare: ['dropback_four_verticals', 'quick_empty_stick', 'rpo_stick'],
    basis: { claim: 'Wide zone system: outside zone base run with boot, keeper and play action off the same first steps (F14.2.2)', status: 'Verified', sources: ['ringer-shanahan', 'sumer-shanahan', 'yahoo-outsidezone'] },
  },
  'family.off.pro-style': {
    core: ['run_power_right', 'run_counter_right', 'run_duo_right', 'play_action_deep_cross', 'pass_dagger'],
    rare: ['quick_empty_stick', 'rpo_stick', 'rpo_glance'],
    basis: { claim: 'Gap system: power, counter and duo with heavy personnel, max-protect play action and deep shots (F14.2.2)', status: '1 of 3', sources: [SF, 'sumer-shanahan'] },
  },
  'family.off.power-spread': {
    core: ['run_power_right', 'run_counter_right', 'run_duo_right', 'rpo_zone_bubble'],
    rare: ['movement_naked_boot', 'pass_yankee'],
    basis: { claim: 'Power spread: gap runs from the gun with the quarterback as a runner (F14.2.3 rule 3)', status: '1 of 3', sources: [SF, 'SF-AF'] },
  },
  'family.off.tempo-spread': {
    core: ['run_inside_zone_right', 'run_split_zone_right', 'rpo_zone_bubble', 'rpo_glance', 'rpo_stick', 'screen_bubble', 'screen_tunnel'],
    rare: ['run_iso_right', 'movement_naked_boot', 'pass_yankee'],
    basis: { claim: 'Tempo spread: a small menu of runs with RPOs attached, signalled from the sideline (F14.2.3 rule 1)', status: '1 of 3', sources: [SF, 'SF-D'] },
  },
  'family.off.spread-option': {
    core: ['run_inside_zone_right', 'run_split_zone_right', 'rpo_zone_bubble', 'rpo_glance'],
    rare: ['pass_yankee', 'pass_mills', 'movement_naked_boot'],
    basis: { claim: 'Spread option: the quarterback is a runner on reads; zone runs with reads and RPOs (F14.2.3 rule 3)', status: '1 of 3', sources: [SF, 'SF-AF'] },
  },
  'family.off.triple-option': {
    core: ['run_dart_right', 'run_iso_right', 'run_power_right', 'play_action_deep_cross'],
    rare: ['dropback_four_verticals', 'pass_mesh', 'pass_y_cross', 'quick_empty_stick', 'screen_bubble'],
    basis: { claim: 'Option families: rare passing, built on play action against defenders committed to the run (F14.2.4)', status: '2 of 3', sources: [SF, 'SF-AE', 'SF-D'] },
  },
  'family.off.pro-passing': {
    core: ['pass_curl_flat', 'pass_shallow_cross', 'pass_y_cross', 'pass_dagger', 'quick_stick', 'pass_snag'],
    rare: ['run_buck_sweep_right', 'rpo_glance'],
    basis: { claim: 'Pro passing families: short and intermediate timing throws tied to the drop (West Coast) and concept words used from many formations (F14.2.1)', status: 'Verified', sources: [SF, 'SF-E', 'SF-F', 'SF-D'] },
  },
  'family.off.spread-rpo': {
    core: ['rpo_zone_bubble', 'rpo_glance', 'rpo_stick', 'run_inside_zone_right', 'screen_bubble'],
    rare: ['run_iso_right', 'movement_naked_boot'],
    basis: { claim: 'Spread RPO: runs with RPOs attached from the gun (F14.2.3 rules 1 and 3)', status: '1 of 3', sources: [SF, 'SF-D'] },
  },
  'family.def.four-down-one-high': {
    core: ['def_cover3_sky', 'def_cover3_match', 'def_nickel_cover3', 'def_cover1_man_free', 'def_cover1_robber'],
    rare: ['def_cover6_qqh', 'def_cover4_palms'],
    basis: { claim: 'Four-down one-high: Cover 3 and Cover 1 with a safety in the box (F14.3.1)', status: '1 of 3', sources: [SF, 'SF-AR'] },
  },
  'family.def.two-high-split-field': {
    core: ['def_cover4_quarters', 'def_nickel_cover4', 'def_cover4_palms', 'def_cover6_qqh', 'def_creeper_field_edge'],
    rare: ['def_cover0_six_man', 'def_cover1_five_man'],
    basis: { claim: 'Two-high split field: quarters with side checks and Cover 6, safeties who fit the run (F14.3.1)', status: '2 of 3', sources: [SF, 'SF-Q', 'SF-M'] },
  },
  'family.def.odd-front': {
    core: ['def_34_cover3', 'def_cover3_fire_zone', 'def_cover3_fire_zone_weak', 'def_cover3_fire3_sim'],
    rare: ['def_tampa2'],
    basis: { claim: 'Odd front, two-gap: three linemen head up and zone pressure from either edge (F14.3.1; the pressure part is Unverified there)', status: '1 of 3', sources: [SF, 'SF-AQ'] },
  },
  'family.def.pressure-man': {
    core: ['def_cover1_five_man', 'def_cover1_slot_blitz', 'def_cover0_six_man', 'def_sim_mug_cover1_rat'],
    rare: ['def_cover2_zone', 'def_tampa2', 'def_cover6_qqh'],
    basis: { claim: 'Pressure man: Cover 1 and Cover 0 with five and six man pressures (F14.3.1, no source read there)', status: 'Assumption', sources: [] },
  },
  'family.def.three-safety': {
    core: ['def_cover3_match', 'def_cover4_quarters', 'def_cover3_cloud', 'def_creeper_safety_insert'],
    rare: ['def_cover0_six_man', 'def_goal_line_65'],
    basis: { claim: 'College three-safety structure: a third safety who adds from depth, match and quarters looks, any of the linebackers and safeties as the fourth or fifth rusher (F14.3.2)', status: '1 of 3', sources: [SF] },
  },
};

/** A coach's book: a starter book's shape plus who owns it, what made it, and his pet plays. */
export interface CoachBook extends StarterBook {
  readonly ownerPersonId: number;
  readonly offenseFamily: string;
  readonly defenseFamily: string;
  /** Plays and calls he goes back to most (ids). His staff and his opponents' film see these again and again. */
  readonly pets: readonly string[];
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

function lean(entries: readonly BookEntry[], f: readonly (FamilyLean | undefined)[]): BookEntry[] {
  const P = COACH_BOOK_PARAMS;
  return entries.map((e) => {
    let w = e.weight;
    for (const l of f) {
      if (l === undefined) continue;
      if (l.core.includes(e.id)) w *= P.core;
      else if (l.rare.includes(e.id)) w *= P.rare;
    }
    return { ...e, weight: w };
  });
}

const isCore = (id: string, f: readonly (FamilyLean | undefined)[]): boolean => f.some((l) => l !== undefined && l.core.includes(id));

/** Cut and re-weight one menu by his taste. Situational entries are never cut (a staff always has a goal-line call). */
function taste(entries: readonly BookEntry[], f: readonly (FamilyLean | undefined)[], s: RandomStream): BookEntry[] {
  const P = COACH_BOOK_PARAMS;
  const anyCount = entries.filter((e) => (e.when ?? 'any') === 'any').length;
  const keepAtLeast = Math.min(P.minPerMenu, anyCount);
  let keptAny = 0;
  const out: BookEntry[] = [];
  // Draw for every entry in menu order, cut or not, so one entry's fate never shifts another's draw.
  const draws = entries.map(() => ({ cut: s.uniform(), z: s.normal() }));
  const remainingAny = (i: number): number => entries.slice(i + 1).filter((e) => (e.when ?? 'any') === 'any').length;
  entries.forEach((e, i) => {
    const d = draws[i]!;
    const situational = (e.when ?? 'any') !== 'any';
    const mustKeep = !situational && keptAny + remainingAny(i) < keepAtLeast;
    if (!situational && !mustKeep && !isCore(e.id, f) && d.cut < P.cutChance) return;
    if (!situational) keptAny++;
    out.push({ ...e, weight: e.weight * Math.min(P.tasteMax, Math.max(P.tasteMin, 1 + P.tasteSd * d.z)) });
  });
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
  for (const menu of menus) for (const e of menu) if ((e.when ?? 'any') === 'any') pool.set(e.id, Math.max(pool.get(e.id) ?? 0, e.weight));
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

/** Mentor carry-over: missing plays from a mentor's same menu may return; his pets are boosted. */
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
  const offF = [FAMILY_LEAN[input.offenseFamily]];
  const defF = [FAMILY_LEAN[input.defenseFamily]];
  const mentors = input.mentors ?? [];
  const baseOff: Menus = { ...input.base.offense, runMiddle: input.base.runMiddle };

  let offense = mapMenus(baseOff, (_k, e) => taste(lean(e, offF), offF, s));
  let defense = mapMenus(input.base.defense, (_k, e) => taste(lean(e, defF), defF, s));
  if (mentors.length > 0) {
    offense = mapMenus(offense, (k, e) => carry(k, e, mentors.map((m) => ({ ...m.offense, runMiddle: m.runMiddle })), baseOff, s));
    defense = mapMenus(defense, (k, e) => carry(k, e, mentors.map((m) => m.defense), input.base.defense, s));
    const inherited = new Set(mentors.flatMap((m) => m.pets));
    boost(offense, inherited, P.mentorPet);
    boost(defense, inherited, P.mentorPet);
  }
  const pets = [...pickPets(Object.values(offense), P.petsOffense, s), ...pickPets(Object.values(defense), P.petsDefense, s)];
  boost(offense, new Set(pets), P.pet);
  boost(defense, new Set(pets), P.pet);

  const { runMiddle, ...offenseKinds } = offense;
  const familyBasis = [...offF, ...defF].flatMap((l) => (l === undefined ? [] : [l.basis]));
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
    pets,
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
