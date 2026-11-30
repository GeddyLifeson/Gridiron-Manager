// The boss's book gate (F14.1.1, G5, F-first-hire-0004): below the head coach the user works in his head coach's
// system, and he can only call what he has learned of it. Coaches joining a staff learn the head coach's
// terminology and system (new calls, concepts, signals) before they can work in it.
//
// What he knows is kept per book item (a play or call id from `full.bookIds`), 0 to 1, in `systemState`. It grows
// three ways, each a separate call the week loop makes:
// - an install meeting on named items (G5: the staff teaches the week's install),
// - practice reps on named items (running them on the field),
// - film study, a little on every item of the book.
// He may call an item once it reaches `USER_BOOK_KNOWN_AT`. An id that is not in the book is never callable: he
// calls from the book he works in (football-content `bookHas`). When his head coach changes, the book changes:
// what he knew of items the new book shares stays, the rest is dropped from the gate (the old book's plays are not
// in the new one). Every coaching chair on offense or defense learns the book (a position coach teaches it before
// he ever calls it), so a promoted position coach arrives at the coordinator chair knowing what he has studied.
//
// The rates below are design values (Assumption). F-book-learn-0001 (Verified, qualitative) says learning a new
// staff's system runs over months and into the second year; no source gives weeks or meeting counts, so the gains
// are tuned to that: one week's full install (meeting, walk-through, practice: F-book-learn-0002) makes a play
// callable, and film alone covers the book in about two seasons of game weeks.
// Pure: no clock, no platform random (P1.1.1).
import { full } from '@gm/football-content';
import type { LiveWorld } from '../loop/types.ts';
import { callersOf, personBook } from './books.ts';

const HEAD = 'pos:head_coach';

/** `LiveWorld.systemState` key of the user's book knowledge. */
export const USER_BOOK_KEY = 'world.user.book';
/** Knowledge at which an item can be called (Assumption: design value). */
export const USER_BOOK_KNOWN_AT = 0.7;
/** Gain per item from one install meeting (Assumption: two meetings and a practice make a play callable). */
export const USER_BOOK_INSTALL_GAIN = 0.3;
/** Gain per item from one practice period running it (Assumption). */
export const USER_BOOK_REP_GAIN = 0.15;
/** Gain on every item of the book from one film session (Assumption). */
export const USER_BOOK_FILM_GAIN = 0.02;

export type LearnWay = 'install' | 'practice' | 'film';

/** Saved state: the head coach whose book he is learning, and what he knows of each item. */
export interface UserBookState {
  readonly headId: number | null;
  readonly teamId: number | null;
  readonly items: Readonly<Record<string, number>>;
}

/** The book he works in now: his head coach's own book, for the first offense or defense chair he holds below the head. Null when he holds none or is the head coach. */
export function workingBook(world: LiveWorld, personId: number): { readonly teamId: number; readonly headId: number; readonly book: full.CoachBook } | null {
  const jobs = [...world.jobs.values()].filter((j) => j.holderPersonId === personId && (j.side === 'offense' || j.side === 'defense') && j.positionId !== HEAD).sort((a, b) => a.id - b.id);
  for (const j of jobs) {
    const c = callersOf(world, j.teamId);
    if (c.head === null || c.head === personId) continue;
    return { teamId: j.teamId, headId: c.head, book: personBook(world, c.head, c.level) };
  }
  return null;
}

function stateOf(world: LiveWorld): UserBookState {
  return (world.systemState.get(USER_BOOK_KEY) as UserBookState | undefined) ?? { headId: null, teamId: null, items: {} };
}

/** His knowledge of his working book, brought up to date with the head coach he serves now (kept items survive a change of book). */
export function userBook(world: LiveWorld): UserBookState {
  const user = world.userPersonId;
  const s = stateOf(world);
  const wb = user === null ? null : workingBook(world, user);
  if (wb === null) return s.headId === null ? s : { headId: null, teamId: null, items: s.items };
  if (wb.headId === s.headId && wb.teamId === s.teamId) return s;
  const ids = full.bookIds(wb.book);
  const items: Record<string, number> = {};
  for (const id of ids) if ((s.items[id] ?? 0) > 0) items[id] = s.items[id]!;
  const next: UserBookState = { headId: wb.headId, teamId: wb.teamId, items };
  world.systemState.set(USER_BOOK_KEY, next);
  return next;
}

/** One learning session. `ids` names the items for install and practice; film covers the whole book. Ids not in the book are ignored. Returns the new state. */
export function learnUserBook(world: LiveWorld, way: LearnWay, ids: readonly string[] = []): UserBookState {
  const user = world.userPersonId;
  const s = userBook(world);
  const wb = user === null ? null : workingBook(world, user);
  if (wb === null) return s;
  const book = new Set(full.bookIds(wb.book));
  const items: Record<string, number> = { ...s.items };
  const add = (id: string, g: number): void => { if (book.has(id)) items[id] = Math.min(1, (items[id] ?? 0) + g); };
  if (way === 'film') for (const id of book) add(id, USER_BOOK_FILM_GAIN);
  else for (const id of [...new Set(ids)].sort()) add(id, way === 'install' ? USER_BOOK_INSTALL_GAIN : USER_BOOK_REP_GAIN);
  const next: UserBookState = { ...s, items };
  world.systemState.set(USER_BOOK_KEY, next);
  return next;
}

export type CallGate = { readonly ok: true } | { readonly ok: false; readonly reason: 'no_book' | 'not_in_book' | 'not_learned'; readonly knowledge: number };

/**
 * May he call this play or call id? With no working book (no chair below a head coach, or he is the head coach and
 * calls his own book) there is no gate. Otherwise the id must be in his head coach's book and learned.
 */
export function userCallGate(world: LiveWorld, contentId: string): CallGate {
  const user = world.userPersonId;
  const wb = user === null ? null : workingBook(world, user);
  if (wb === null) return { ok: true };
  if (!full.bookHas(wb.book, contentId)) return { ok: false, reason: 'not_in_book', knowledge: 0 };
  const k = userBook(world).items[contentId] ?? 0;
  return k >= USER_BOOK_KNOWN_AT ? { ok: true } : { ok: false, reason: 'not_learned', knowledge: k };
}

/** Every id of his working book he can call now, sorted. Null with no working book (no gate). */
export function learnedCalls(world: LiveWorld): readonly string[] | null {
  const user = world.userPersonId;
  const wb = user === null ? null : workingBook(world, user);
  if (wb === null) return null;
  const items = userBook(world).items;
  return full.bookIds(wb.book).filter((id) => (items[id] ?? 0) >= USER_BOOK_KNOWN_AT);
}
