// Graded interview work done in the room (S6.4.1, E2.4.3 segments 4 and 5). Every item has one right
// answer worked out exactly, never by a model (Marlon 2026-11-26 14:52: knowledge parts graded on
// correctness):
// - kneel: the school's kneel-down arithmetic (teaching/drills.ts `kneelOut`, N5.3.3 rule 1) over the
//   chair's own rule set, so the interview grades him with the same tool the job uses;
// - protection: is the quarterback hot? F5.1.2: an n-man protection blocks n rushers and is hot against
//   one more (glossary "Hot" Verified), so the answer is rushers > blockers;
// - shell: which shell a coverage family plays, from the school's A4 table (teaching/film.ts
//   SHELL_BY_FAMILY: cover-0, single-high Verified; two-high 2 of 3).
// Sheets are drawn on a keyed stream of the world seed (J13), the same sheet for the same chair. Tasks with
// no in-room sheet open the job's own screen instead; parts with no exact answer (the fourth-down call on
// the head coach's board, film tagging, game plans, installs, programs, evaluations) are owed.
import { stream } from '@gm/engine-core';
import { resolveRuleSet } from '@gm/rules-data';
import type { RuleSet } from '@gm/schema';
import type { loop } from '@gm/world';
import { kneelOut, type KneelState, type Shell } from '../../teaching/drills.ts';
import { SHELL_BY_FAMILY } from '../../teaching/film.ts';
import { TWO_MINUTE_MARK_S, type TeachingRules } from '../../teaching/rules.ts';
import type { GradedItem } from './sit.ts';

type LiveWorld = loop.LiveWorld;

const STREAM_WORK = 'career.interview.work';

/** One game-management situation: his side leads, has the ball, the clock starts on the snap. Can he kneel it out? */
export interface KneelItem extends KneelState { readonly id: string; readonly kind: 'kneel' }

/** A protection count on the board: `blockers` stay in (5, 6 or 7), the defense rushes `rushers`. Is the quarterback hot? */
export interface ProtectionItem { readonly id: string; readonly kind: 'protection'; readonly blockers: 5 | 6 | 7; readonly rushers: number }

/** A coverage check: does this coverage family play this shell? */
export interface ShellItem { readonly id: string; readonly kind: 'shell'; readonly coverage: string; readonly shell: Shell }

export type WorkItem = KneelItem | ProtectionItem | ShellItem;

/** The sheet for one task. Every item is answered yes or no; his answers come back in item order. */
export interface WorkSheet { readonly taskId: string; readonly items: readonly WorkItem[] }

/** What each in-room sheet holds, in order. */
const MIX: Readonly<Record<string, readonly WorkItem['kind'][]>> = {
  game_management: ['kneel', 'kneel', 'kneel', 'kneel', 'kneel', 'kneel'],
  // E2.4.3 segment 4: a protection problem and a coverage check (the fourth-down decision has no exact key yet).
  board_work: ['protection', 'protection', 'protection', 'shell', 'shell', 'shell'],
  // S6.4.1: the head coach's "what if" on the board: late-clock, pressure and coverage what-ifs.
  board_what_if: ['kneel', 'kneel', 'protection', 'protection', 'shell', 'shell'],
};

/** Tasks with an in-room sheet, and how many items each has. */
export const ROOM_TASKS: Readonly<Record<string, number>> = Object.fromEntries(Object.entries(MIX).map(([k, m]) => [k, m.length]));

/** Coverage families with a shell label, in a fixed order (draws index into it). */
export const SHEET_COVERAGES: readonly string[] = Object.keys(SHELL_BY_FAMILY).filter((k) => SHELL_BY_FAMILY[k] !== null).sort();
const SHELLS: readonly Shell[] = ['one_high', 'two_high', 'zero_high'];

/** True when a sheet needs the chair's rule set (it has clock items). */
export function needsRules(taskId: string): boolean {
  return (MIX[taskId] ?? []).includes('kneel');
}

export function teachingRulesOf(rs: Pick<RuleSet, 'num' | 'bool'>): TeachingRules {
  const radioAllowed = rs.bool('comm.c2p_allowed');
  return {
    playClockS: rs.num('clock.play_clock_s'),
    playClockAfterStoppageS: rs.num('clock.play_clock_after_stoppage_s'),
    twoMinuteStop: rs.bool('clock.two_minute_timeout'),
    twoMinuteMarkS: TWO_MINUTE_MARK_S,
    timeoutsPerHalf: rs.num('timeout.per_half'),
    radioAllowed,
    radioCutoffS: radioAllowed ? rs.num('comm.c2p_cutoff_seconds') : 0,
  };
}

/** The rule set of the competition a team plays in, or null. */
export function chairRules(world: LiveWorld, teamId: number): TeachingRules | null {
  const comp = world.competitions.find((c) => c.teamIds.includes(teamId));
  if (!comp) return null;
  return teachingRulesOf(resolveRuleSet(comp.ruleSetId));
}

/**
 * The kneel sheet for one chair: `n` situations, clock 0:20 to 2:40, any down, the opponent's timeouts
 * up to the half's allowance. Past two minutes is set from the clock (a reading above the mark has not
 * crossed it yet).
 */
export function kneelSheet(world: LiveWorld, seatId: number, season: number, rules: TeachingRules, n = 6): Omit<WorkSheet, 'items'> & { readonly items: readonly KneelItem[] } {
  const rng = stream(world.seed, STREAM_WORK, [seatId, season]);
  const items: KneelItem[] = [];
  for (let i = 0; i < n; i++) {
    const clockS = 20 + Math.floor(rng.uniform() * 141);
    const down = (1 + Math.floor(rng.uniform() * 4)) as 1 | 2 | 3 | 4;
    const opponentTimeouts = Math.floor(rng.uniform() * (rules.timeoutsPerHalf + 1));
    items.push({ id: `kneel.${i + 1}`, kind: 'kneel', clockS, down, opponentTimeouts, pastTwoMinute: clockS <= rules.twoMinuteMarkS });
  }
  return { taskId: 'game_management', items };
}

/**
 * The in-room sheet for one task of one chair, or null when the task has none (or needs the chair's rule
 * set and there is none). game_management keeps its own stream key so its sheet never changes.
 */
export function workSheet(world: LiveWorld, taskId: string, seatId: number, season: number, rules: TeachingRules | null): WorkSheet | null {
  const mix = MIX[taskId];
  if (!mix || (rules === null && needsRules(taskId))) return null;
  if (taskId === 'game_management') return kneelSheet(world, seatId, season, rules!, mix.length);
  const rng = stream(world.seed, STREAM_WORK, [seatId, season, taskId]);
  const pick = (n: number): number => Math.min(n - 1, Math.floor(rng.uniform() * n));
  const items: WorkItem[] = mix.map((kind, i): WorkItem => {
    const id = `${kind}.${i + 1}`;
    if (kind === 'kneel') {
      const clockS = 20 + Math.floor(rng.uniform() * 141);
      const down = (1 + pick(4)) as 1 | 2 | 3 | 4;
      const opponentTimeouts = pick(rules!.timeoutsPerHalf + 1);
      return { id, kind, clockS, down, opponentTimeouts, pastTwoMinute: clockS <= rules!.twoMinuteMarkS };
    }
    if (kind === 'protection') return { id, kind, blockers: (5 + pick(3)) as 5 | 6 | 7, rushers: 3 + pick(5) };
    return { id, kind, coverage: SHEET_COVERAGES[pick(SHEET_COVERAGES.length)]!, shell: SHELLS[pick(SHELLS.length)]! };
  });
  return { taskId, items };
}

/** The right answer to one item (exact arithmetic or table, never a model). */
export function itemKey(x: WorkItem, rules: TeachingRules | null): boolean {
  if (x.kind === 'protection') return x.rushers > x.blockers;
  if (x.kind === 'shell') return SHELL_BY_FAMILY[x.coverage] === x.shell;
  if (rules === null) throw new Error('a clock item needs the chair rule set');
  return kneelOut(x, rules).canKneelOut;
}

/** The right answer to each item. */
export function sheetKey(sheet: WorkSheet, rules: TeachingRules | null): readonly boolean[] {
  return sheet.items.map((x) => itemKey(x, rules));
}

/** His answers marked against the key; an unanswered item is wrong. */
export function markSheet(sheet: WorkSheet, rules: TeachingRules | null, answers: readonly (boolean | null)[]): GradedItem[] {
  const key = sheetKey(sheet, rules);
  return key.map((k, i) => ({ correct: answers[i] === k }));
}
