// Graded interview work done in the room (S6.4.1, E2.4.3 segment 5): short timed game-management
// situations with one right answer each. The answer is the school's exact kneel-down arithmetic
// (teaching/drills.ts `kneelOut`, N5.3.3 rule 1) over the chair's own rule set, so the interview grades him
// with the same tool the job uses. Situations are drawn on a keyed stream of the world seed (J13), the same
// sheet for the same chair. Tasks with no in-room sheet open the job's own screen instead.
import { stream } from '@gm/engine-core';
import { resolveRuleSet } from '@gm/rules-data';
import type { RuleSet } from '@gm/schema';
import type { loop } from '@gm/world';
import { kneelOut, type KneelState } from '../../teaching/drills.ts';
import { TWO_MINUTE_MARK_S, type TeachingRules } from '../../teaching/rules.ts';
import type { GradedItem } from './sit.ts';

type LiveWorld = loop.LiveWorld;

const STREAM_WORK = 'career.interview.work';

/** One game-management situation: his side leads, has the ball, the clock starts on the snap. Can he kneel it out? */
export interface KneelItem extends KneelState { readonly id: string; readonly kind: 'kneel' }

/** The sheet for one task. His answers come back in item order. */
export interface WorkSheet { readonly taskId: string; readonly items: readonly KneelItem[] }

/** Tasks with an in-room sheet, and how many situations each has. */
export const ROOM_TASKS: Readonly<Record<string, number>> = { game_management: 6 };

/** The school's rule view of a rule set (keys as teaching/rules.ts reads them). */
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
export function kneelSheet(world: LiveWorld, seatId: number, season: number, rules: TeachingRules, n = ROOM_TASKS['game_management'] ?? 6): WorkSheet {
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

/** The right answer to each item (exact arithmetic, never a model). */
export function sheetKey(sheet: WorkSheet, rules: TeachingRules): readonly boolean[] {
  return sheet.items.map((x) => kneelOut(x, rules).canKneelOut);
}

/** His answers marked against the key; an unanswered item is wrong. */
export function markSheet(sheet: WorkSheet, rules: TeachingRules, answers: readonly (boolean | null)[]): GradedItem[] {
  const key = sheetKey(sheet, rules);
  return key.map((k, i) => ({ correct: answers[i] === k }));
}
