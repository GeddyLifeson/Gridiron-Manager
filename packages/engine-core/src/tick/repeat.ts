// Sideline corrections in the play (S5.2.2 rule 2, as amended by MA-92). A correction the user (or an AI position
// coach) gave between series rides on the player's slot as `SlotInfo.repeat`; every stage that draws a chance of one
// of the failures the truth record names (`lost_<contest>`, `mental_<cause>`, `tackle_<outcome>`, `foul_<foulId>`)
// passes that chance through here. Same rule as career seats `failureChance`: the odds of the named failure × factor
// (an odds ratio, MA-95; for a rare failure that is p × factor), + add,
// plus the `add` of every other correction (a hesitant player is worse at everything). With no correction the chance
// comes back untouched, bit for bit, so games without the seat (and the golden hashes) do not move.
import type { SlotInfo } from '@gm/schema';
import { clampProbability } from '../contest/math.ts';

/** True when the slot carries any correction that can change a chance of failure `kind`. */
export function repeatTouches(slot: SlotInfo, kind: string): boolean {
  const r = slot.repeat;
  if (r === undefined) return false;
  for (let i = 0; i < r.length; i++) if (r[i]!.kind === kind || r[i]!.add > 0) return true;
  return false;
}

/**
 * Chance `p` of failure `kind` for this slot after its corrections. Untouched (the same number) without one that
 * applies; otherwise kept inside the contest floor and ceiling (J6.1.3: a possible act never has a chance of 0 or 1).
 */
export function repeatChance(slot: SlotInfo, kind: string, p: number): number {
  if (!repeatTouches(slot, kind)) return p;
  const r = slot.repeat!;
  let q = p;
  for (let i = 0; i < r.length; i++) if (r[i]!.kind === kind) { const f = r[i]!.factor; q = (q * f) / (1 - q + q * f) + r[i]!.add; }
  for (let i = 0; i < r.length; i++) if (r[i]!.kind !== kind && r[i]!.add > 0) q += r[i]!.add;
  return clampProbability(q);
}

/** Chance a corrected man keeps a loss of `kind` the walk gave him (block contests): the product of his factors. 1 without one. */
export function repeatKeep(slot: SlotInfo, kind: string): number {
  const r = slot.repeat;
  if (r === undefined) return 1;
  let k = 1;
  for (let i = 0; i < r.length; i++) if (r[i]!.kind === kind) k *= r[i]!.factor;
  return k;
}

/** The `add` of all his corrections: the extra chance a hesitant man fails at once (block contests). 0 without one. */
export function repeatHesitancy(slot: SlotInfo): number {
  const r = slot.repeat;
  if (r === undefined) return 0;
  let h = 0;
  for (let i = 0; i < r.length; i++) h += r[i]!.add;
  return h < 1 ? h : 1;
}

/**
 * For one draw that decides among several failures afterwards (a defender's offside, encroachment or neutral zone
 * infraction; a taunt, strike or other conduct foul): the chance after the first of `kinds` the slot carries a
 * correction for, else after the first kind (so a hesitant man's add still counts). Untouched without one.
 */
export function repeatChanceAny(slot: SlotInfo, kinds: readonly string[], p: number): number {
  const r = slot.repeat;
  if (r === undefined) return p;
  for (let k = 0; k < kinds.length; k++) for (let i = 0; i < r.length; i++) if (r[i]!.kind === kinds[k]) return repeatChance(slot, kinds[k]!, p);
  return repeatChance(slot, kinds[0]!, p);
}
