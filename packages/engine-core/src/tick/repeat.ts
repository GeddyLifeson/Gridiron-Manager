// Sideline corrections in the play (S5.2.2 rules 2 and 3, as amended by MA-92, MA-95 and MA-96). A correction the user
// (or an AI position coach) gave between series rides on the player's slot as `SlotInfo.repeat`; every stage that draws
// a chance of one of the failures the truth record names (`lost_<contest>`, `mental_<cause>`, `tackle_<outcome>`,
// `foul_<foulId>`) passes that chance through here. Same rule as career seats `failureChance`: the odds of the failure
// times the factor of every correction on that kind and of every `*` correction (a hesitant player is worse at
// everything, MA-96). Factors are odds ratios: below 1 a right correction (MA-95), above 1 hesitancy. With no
// correction the chance comes back untouched, bit for bit, so games without the seat (and the golden hashes) do not move.
import type { SlotInfo } from '@gm/schema';
import { clampProbability } from '../contest/math.ts';

/** The kind a hesitant player's correction carries: it lands on every failure he can have. */
export const REPEAT_ALL = '*';

/** True when the slot carries any correction that can change a chance of failure `kind`. */
export function repeatTouches(slot: SlotInfo, kind: string): boolean {
  const r = slot.repeat;
  if (r === undefined) return false;
  for (let i = 0; i < r.length; i++) if ((r[i]!.kind === kind || r[i]!.kind === REPEAT_ALL) && r[i]!.factor !== 1) return true;
  return false;
}

/** The odds ratio on failure `kind` for this slot: the product of the factors that apply. 1 without one. */
export function repeatOdds(slot: SlotInfo, kind: string): number {
  const r = slot.repeat;
  if (r === undefined) return 1;
  let f = 1;
  for (let i = 0; i < r.length; i++) if (r[i]!.kind === kind || r[i]!.kind === REPEAT_ALL) f *= r[i]!.factor;
  return f;
}

/** Chance `p` with its odds multiplied by `f` (an odds ratio). */
export function oddsScaled(p: number, f: number): number {
  return (p * f) / (1 - p + p * f);
}

/**
 * Chance `p` of failure `kind` for this slot after its corrections. Untouched (the same number) without one that
 * applies; otherwise kept inside the contest floor and ceiling (J6.1.3: a possible act never has a chance of 0 or 1).
 */
export function repeatChance(slot: SlotInfo, kind: string, p: number): number {
  if (!repeatTouches(slot, kind)) return p;
  return clampProbability(oddsScaled(p, repeatOdds(slot, kind)));
}

/**
 * For one draw that decides among several failures afterwards (a defender's offside, encroachment or neutral zone
 * infraction; a taunt, strike or other conduct foul): the chance after the first of `kinds` the slot carries a
 * correction for, else after the first kind (so a hesitant man's `*` still counts). Untouched without one.
 */
export function repeatChanceAny(slot: SlotInfo, kinds: readonly string[], p: number): number {
  const r = slot.repeat;
  if (r === undefined) return p;
  for (let k = 0; k < kinds.length; k++) for (let i = 0; i < r.length; i++) if (r[i]!.kind === kinds[k]) return repeatChance(slot, kinds[k]!, p);
  return repeatChance(slot, kinds[0]!, p);
}
