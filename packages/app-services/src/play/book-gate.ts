// The boss's book gate on career game days (F14.1.1, F-first-hire-0005; world turnover/user-book.ts). Below the head
// coach the user calls only what he has learned of his head coach's book. This file is the host side:
// - `learnedOf`: the set the console's `learned` gate reads at kickoff (null with no gate: he is the head coach,
//   holds no chair below one, or the career has no live world).
// - `gatedConsole`: a console setup with that gate on it.
// - `weekBookLearning` / `learnFromWeek`: what one game week taught him, from the week loop's blocks (install order
//   meeting, walk-through, full-speed reps: F-book-learn-0002). An install
//   meeting on a sheet box teaches its plays ('install'), each walkthrough and practice day that reps the box from
//   its install day to the game is a practice session ('practice'), and the week's self-scout film review is one
//   film session over the whole book ('film').
// Clock plays (kneel, spike) are in every team's book and are never gated: every caller has a victory formation and
// a clock-stop call (B1 timing rules make them plain procedure, not a scheme).
// Pure apart from the world it is handed (P1.1.1).
import { full, type gameplan as gp } from '@gm/football-content';
import { turnover, type loop } from '@gm/world';
import type { ConsoleConfig } from '../commands/game-calling/index.ts';
import type { DraftUnit } from '../sheet-bridge/staff.ts';

/** Play kinds every book has and the gate never refuses. */
const ALWAYS_CALLABLE_KINDS: ReadonlySet<string> = new Set(['kneel', 'spike']);
const ALWAYS_CALLABLE: readonly string[] = full.FULL_PLAYS.filter((p) => ALWAYS_CALLABLE_KINDS.has(p.kind)).map((p) => p.id).sort();

/** The ids he may call now, or null when no gate applies. */
export function learnedOf(world: loop.LiveWorld | null | undefined): ReadonlySet<string> | null {
  if (!world) return null;
  const ids = turnover.learnedCalls(world);
  return ids === null ? null : new Set([...ids, ...ALWAYS_CALLABLE]);
}

/** His head coach's book while he holds a chair below one (the book his sheets are drafted from), or null. */
export function bossBookOf(world: loop.LiveWorld | null | undefined): { readonly teamId: number; readonly headId: number; readonly ids: readonly string[] } | null {
  if (!world || world.userPersonId === null) return null;
  const wb = turnover.workingBook(world, world.userPersonId);
  return wb === null ? null : { teamId: wb.teamId, headId: wb.headId, ids: full.bookIds(wb.book) };
}

/** The console setup with the book gate set (unchanged when there is no gate). */
export function gatedConsole(cfg: ConsoleConfig, learned: ReadonlySet<string> | null): ConsoleConfig {
  return learned === null ? cfg : { ...cfg, learned };
}

/** One learning session for `learnUserBook`. */
export interface BookLesson { readonly way: turnover.LearnWay; readonly ids: readonly string[] }

/** What the week's blocks expose a sheet box to, in the week loop's install map shape (`SeatWeekLoop.installFor`). */
export interface WeekExposure {
  readonly items: readonly { readonly id: string; readonly meeting: boolean | 'mentioned'; readonly walkthrough: boolean; readonly practiceReps: number }[];
}

/**
 * The lessons of one game week, in a fixed order: install meetings first, then practice, then film. A box only
 * "mentioned" in a meeting is not taught. Box ids are `${unit}:${boxId}` as the week loop writes them.
 */
export function weekBookLearning(sheets: Readonly<Record<DraftUnit, gp.Sheet>>, exposure: WeekExposure, filmReviewed: boolean): readonly BookLesson[] {
  const playsOf = new Map<string, readonly string[]>();
  for (const unit of ['offense', 'defense'] as const) {
    for (const box of sheets[unit].boxes) playsOf.set(`${unit}:${box.id}`, [...new Set(box.entries.map((e) => e.call.playId))].sort());
  }
  const installed: string[] = [];
  const practiced: string[][] = [];
  for (const item of exposure.items) {
    const ids = playsOf.get(item.id);
    if (!ids || ids.length === 0) continue;
    if (item.meeting === true) installed.push(...ids);
    const sessions = item.practiceReps + (item.walkthrough ? 1 : 0);
    for (let i = 0; i < sessions; i++) (practiced[i] ??= []).push(...ids);
  }
  const out: BookLesson[] = [];
  if (installed.length) out.push({ way: 'install', ids: [...new Set(installed)].sort() });
  for (const ids of practiced) out.push({ way: 'practice', ids: [...new Set(ids)].sort() });
  if (filmReviewed) out.push({ way: 'film', ids: [] });
  return out;
}

/** Applies the week's lessons to his book knowledge. No effect without a working book (user-book.ts). */
export function learnFromWeek(world: loop.LiveWorld, lessons: readonly BookLesson[]): turnover.UserBookState {
  let s = turnover.userBook(world);
  for (const l of lessons) s = turnover.learnUserBook(world, l.way, l.ids);
  return s;
}
