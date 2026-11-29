// Every coach in the world calls from his own book (F14.1.1 rule 2 and AI use, K2.1.2, G3). Marlon 2026-11-29
// 12:27 UTC: "Each head coach should have their own plays made/used in their playbooks just like real life."
//
// A book belongs to the PERSON, not the team: it follows him through job moves, so when a new head coach or
// coordinator arrives the team's calls change. What makes it (football-content coach-books.ts):
// - his families: drawn once per person and level kind from the coach population's family weights (coach-ai
//   profile/population.ts, K2.2.1), on a stream keyed by the person alone;
// - his coaching tree: the head coaches he served under (world staff seasons), closest first, at most
//   BOOK_MENTORS; their books are made without their own mentors (one generation deep, so no cycles);
// - the level starter book (STARTER_BOOK_BY_LEVEL) as the menus every staff could install.
// Below the head coach the caller works in the head coach's system (F14.1.1 "Below that rung the user works in a
// system his boss chose"): a coordinator's side of the team book is made with the head coach's family for that
// side, and the head coach as his first mentor (his plays and pet plays carry over), on top of his own taste.
// Pure: no clock, no platform random (P1.1.1). Books are read once per season and kept.
import { stream } from '@gm/engine-core';
import { full } from '@gm/football-content';
import { profile } from '@gm/coach-ai';
import type { LiveWorld } from '../loop/types.ts';
import { levelOfTeam } from './binding.ts';

export const STREAM_BOOKS = 'world.coach.book';
export const STREAM_FAMILY = 'world.coach.family';
const HEAD = 'pos:head_coach';

/** How many head coaches of his past carry into a coach's book, closest first (Assumption: design value). */
export const BOOK_MENTORS = 2;

export type BookLevel = 'pro' | 'college';
export type CallSide = 'offense' | 'defense';

/** The coach-population level of a world level (the population's own level list; anything else reads as college). */
export function bookLevelOf(level: string): BookLevel {
  const known = profile.LEVELS as readonly string[];
  return (known.includes(level) ? level : 'college') as BookLevel;
}

function drawFamily(weights: Readonly<Record<string, number>>, u: number): string {
  const ids = Object.keys(weights).sort();
  const total = ids.reduce((a, id) => a + Math.max(0, weights[id]!), 0);
  let x = u * total;
  for (const id of ids) { x -= Math.max(0, weights[id]!); if (x < 0) return id; }
  return ids[ids.length - 1]!;
}

/** A coach's own offensive and defensive families at a level (the same person and level always get the same pair). */
export function familiesOf(world: LiveWorld, personId: number, level: BookLevel): { offense: string; defense: string } {
  const pop = profile.getPopulation(level, 'headCoach');
  const s = stream(world.seed, STREAM_FAMILY, [personId, level]);
  return { offense: drawFamily(pop.families.offense, s.uniform()), defense: drawFamily(pop.families.defense, s.uniform()) };
}

/** Head coaches a person served under (not himself), most recent first, distinct. */
export function mentorsOf(world: LiveWorld, personId: number, max = BOOK_MENTORS): number[] {
  const out: number[] = [];
  for (let i = world.staffSeasons.length - 1; i >= 0 && out.length < max; i--) {
    const s = world.staffSeasons[i]!;
    if (s.headCoachId === null || s.headCoachId === personId || out.includes(s.headCoachId)) continue;
    if (s.staffIds.includes(personId)) out.push(s.headCoachId);
  }
  return out;
}

interface BookCache { readonly season: number; readonly books: Map<string, full.CoachBook> }
const CACHE = new WeakMap<LiveWorld, BookCache>();

function cached(world: LiveWorld, key: string, make: () => full.CoachBook): full.CoachBook {
  const season = world.date.seasonYear;
  let c = CACHE.get(world);
  if (!c || c.season !== season) { c = { season, books: new Map() }; CACHE.set(world, c); }
  const hit = c.books.get(key);
  if (hit) return hit;
  const b = make();
  c.books.set(key, b);
  return b;
}

function bareBook(world: LiveWorld, personId: number, level: BookLevel): full.CoachBook {
  return cached(world, `bare:${personId}:${level}`, () => {
    const f = familiesOf(world, personId, level);
    return full.coachBook({ personId, offenseFamily: f.offense, defenseFamily: f.defense, base: full.starterBookFor(level), stream: stream(world.seed, STREAM_BOOKS, ['bare', personId, level]) });
  });
}

/** A coach's own book at a level: his families, his taste and pet plays, and his coaching tree. */
export function personBook(world: LiveWorld, personId: number, level: BookLevel): full.CoachBook {
  return cached(world, `own:${personId}:${level}`, () => {
    const f = familiesOf(world, personId, level);
    const mentors = mentorsOf(world, personId).map((m) => bareBook(world, m, level));
    return full.coachBook({
      personId, offenseFamily: f.offense, defenseFamily: f.defense, base: full.starterBookFor(level),
      mentors, stream: stream(world.seed, STREAM_BOOKS, ['own', personId, level]),
    });
  });
}

/**
 * The book a caller below the head coach calls from on his side: the head coach's family on that side (he works in
 * the boss's system), the head coach first among his mentors, his own taste and pets on top.
 */
export function systemBook(world: LiveWorld, callerId: number, headId: number, level: BookLevel): full.CoachBook {
  if (callerId === headId) return personBook(world, headId, level);
  return cached(world, `sys:${callerId}:${headId}:${level}`, () => {
    const boss = familiesOf(world, headId, level);
    const mentors = [personBook(world, headId, level), ...mentorsOf(world, callerId).filter((m) => m !== headId).map((m) => bareBook(world, m, level))].slice(0, BOOK_MENTORS);
    return full.coachBook({
      personId: callerId, offenseFamily: boss.offense, defenseFamily: boss.defense,
      base: full.starterBookFor(level), mentors, stream: stream(world.seed, STREAM_BOOKS, ['sys', callerId, headId, level]),
    });
  });
}

/** Who calls for a team, and at which book level: plain data, so a season can keep it and rebuild the same books. */
export interface TeamCallers {
  readonly teamId: number;
  readonly level: BookLevel;
  readonly head: number | null;
  readonly offense: number | null;
  readonly defense: number | null;
}

/** Holders of a team's head chair and play-calling chairs now (the head coach where no coordinator calls a side). */
export function callersOf(world: LiveWorld, teamId: number): TeamCallers {
  let head: number | null = null, offense: number | null = null, defense: number | null = null;
  for (const j of [...world.jobs.values()].filter((x) => x.teamId === teamId).sort((a, b) => a.id - b.id)) {
    if (j.holderPersonId === null) continue;
    if (j.positionId === HEAD) head ??= j.holderPersonId;
    else if (j.callsPlays && j.side === 'offense') offense ??= j.holderPersonId;
    else if (j.callsPlays && j.side === 'defense') defense ??= j.holderPersonId;
  }
  return { teamId, level: bookLevelOf(levelOfTeam(world, teamId)), head, offense: offense ?? head, defense: defense ?? head };
}

/** The book of one side: its caller's book in the head coach's system, or null with nobody in the chair. */
export function sideBookOf(world: LiveWorld, c: TeamCallers, side: CallSide): full.CoachBook | null {
  const caller = c[side];
  if (caller === null) return null;
  return c.head === null ? personBook(world, caller, c.level) : systemBook(world, caller, c.head, c.level);
}

/**
 * The team's game book: offensive menus from its offensive caller's book, defensive menus from its defensive caller's.
 * Null when neither chair is held (the level starter book is then used).
 */
export function teamBookOf(world: LiveWorld, c: TeamCallers): full.StarterBook | null {
  const off = sideBookOf(world, c, 'offense'), def = sideBookOf(world, c, 'defense');
  if (off === null && def === null) return null;
  const base = full.starterBookFor(c.level);
  const o = off ?? base, d = def ?? base;
  return {
    id: `team.${c.teamId}.${off?.ownerPersonId ?? 'starter'}.${def?.ownerPersonId ?? 'starter'}`,
    name: `Team ${c.teamId} game book`,
    offense: o.offense, runMiddle: o.runMiddle, defense: d.defense,
    basis: [...base.basis, ...full.COACH_BOOK_BASIS],
  };
}

/** The team's game book from whoever holds its chairs now. */
export function teamBook(world: LiveWorld, teamId: number): full.StarterBook | null {
  return teamBookOf(world, callersOf(world, teamId));
}

/**
 * The book the user works in and must learn (F14.1.1, G5): for each side he calls, the side book of his team (his
 * head coach's system). Empty when he holds no play-calling chair or is the head coach himself (his own book).
 */
export function bookToLearn(world: LiveWorld, personId: number): { readonly side: CallSide; readonly teamId: number; readonly book: full.CoachBook }[] {
  const out: { side: CallSide; teamId: number; book: full.CoachBook }[] = [];
  for (const j of [...world.jobs.values()].filter((x) => x.holderPersonId === personId && x.callsPlays && x.positionId !== HEAD).sort((a, b) => a.id - b.id)) {
    if (j.side !== 'offense' && j.side !== 'defense') continue;
    const c = callersOf(world, j.teamId);
    if (c.head === null || c.head === personId) continue;
    out.push({ side: j.side, teamId: j.teamId, book: personBook(world, c.head, c.level) });
  }
  return out;
}
