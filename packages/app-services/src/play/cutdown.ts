// M6.4 cutdown on the user's own club in a career. The world's roster cycle cuts every club to its limit
// (world/turnover moves.ts, the AI general manager's board, K7.4.5). On the user's club the final roster
// follows `power.final_say_roster` (M6 "Who decides", L5.2.1): with it the user's board is the decision; when
// he handed the field to his personnel man that man decides; without it every place the user's board differs
// from the general manager's is a request, granted with the M3.6.2 voice chance. Nothing here reads a true
// rating: the order of the roster is the club's own grade (the policy hands it over sorted by it).
import { stream, type WorldSeed } from '@gm/engine-core';
import { personnel } from '@gm/league';
import type { Authority } from '../read-models/draft-room/authority.ts';

/** One place the user's board differs from what he expects the general manager to do. */
export interface CutdownRequest {
  readonly personId: number;
  readonly ask: 'keep' | 'release';
  /** How hard he pushes (M3.6.2): mentioning costs nothing, insisting spends standing. */
  readonly strength: personnel.Strength;
}

/** The user's cutdown orders for one club and season. */
export interface CutdownOrders {
  readonly teamId: number;
  readonly requests: readonly CutdownRequest[];
}

export interface CutdownInput {
  /** The club's roster, best first by the club's own grade. */
  readonly roster: readonly number[];
  readonly limit: number;
  /** Least players kept at each position (the roster template). */
  readonly minByPosition: Readonly<Record<string, number>>;
  readonly positionOf: (personId: number) => string;
  /** The general manager's own keep list, or null when he files none (then the world's default board stands). */
  readonly gmKeep: readonly number[] | null;
}

export interface CutdownVoice {
  readonly authority: Authority;
  /** L5 relationship with the general manager, 0 to 1 (the voice chance scales with it). */
  readonly relationship: number;
  readonly seed: WorldSeed;
  readonly season: number;
}

export type CutdownOutcomeReason = 'final_say' | 'department_agrees' | 'persuaded' | 'overruled' | 'delegated' | 'illegal' | 'not_on_roster';

export interface CutdownOutcome {
  readonly personId: number;
  readonly ask: 'keep' | 'release';
  readonly strength: personnel.Strength;
  readonly granted: boolean;
  readonly reason: CutdownOutcomeReason;
  /** Standing with the general manager this request spends now (M3.6.2 rule 1; repaid or lost when it plays out). */
  readonly standing: number;
}

export interface CutdownResult { readonly keep: readonly number[]; readonly outcomes: readonly CutdownOutcome[] }

/** Stream of the voice draws, keyed by season and player, so a request's outcome does not hang on the others. */
export const STREAM_CUTDOWN_VOICE = 'career.cutdown.voice';

/** The world's default board when no general manager board is filed: each position's least count by grade, then the best of the rest (moves.ts). */
export function defaultKeep(i: CutdownInput): number[] {
  const kept = new Set<number>();
  const have: Record<string, number> = {};
  for (const id of i.roster) {
    const pos = i.positionOf(id);
    if ((have[pos] ?? 0) < (i.minByPosition[pos] ?? 0)) { kept.add(id); have[pos] = (have[pos] ?? 0) + 1; }
  }
  for (const id of i.roster) { if (kept.size >= i.limit) break; kept.add(id); }
  return i.roster.filter((id) => kept.has(id));
}

/**
 * The final roster of the user's club. Granted keeps push out the lowest-graded player the general manager
 * kept whom no granted request protects and whose position stays at its least count; a keep with no such
 * player to push out is illegal (the roster limit, C5.7.1). Granted releases free a place the general
 * manager fills with his best cut player at that position or, failing that, his best cut player.
 */
export function resolveCutdown(i: CutdownInput, orders: CutdownOrders | null, voice: CutdownVoice): CutdownResult {
  const base = i.gmKeep ?? defaultKeep(i);
  const keep = new Set(base);
  const onRoster = new Set(i.roster);
  const rank = new Map(i.roster.map((id, n) => [id, n] as const));
  const outcomes: CutdownOutcome[] = [];
  if (!orders || orders.requests.length === 0) return { keep: i.roster.filter((id) => keep.has(id)), outcomes };
  const protectedIds = new Set<number>();
  const count = (pos: string) => [...keep].filter((id) => i.positionOf(id) === pos).length;
  const seen = new Set<number>();
  for (const r of orders.requests) {
    if (seen.has(r.personId)) continue;
    seen.add(r.personId);
    const out = (granted: boolean, reason: CutdownOutcomeReason, standing = 0) => outcomes.push({ personId: r.personId, ask: r.ask, strength: r.strength, granted, reason, standing });
    if (!onRoster.has(r.personId)) { out(false, 'not_on_roster'); continue; }
    const agrees = r.ask === 'keep' ? keep.has(r.personId) : !keep.has(r.personId);
    if (agrees) { protectedIds.add(r.personId); out(true, 'department_agrees'); continue; }
    if (voice.authority === 'delegated') { out(false, 'delegated'); continue; }
    // The move the request needs, checked for legality before anyone weighs it (voiceChance: illegal is 0).
    let swap: number | null = null;
    if (r.ask === 'keep') {
      const pushable = [...keep].filter((id) => !protectedIds.has(id) && count(i.positionOf(id)) > (i.minByPosition[i.positionOf(id)] ?? 0) || (!protectedIds.has(id) && i.positionOf(id) === i.positionOf(r.personId)));
      pushable.sort((a, b) => rank.get(b)! - rank.get(a)!);
      swap = pushable[0] ?? null;
      if (swap === null && keep.size >= i.limit) { out(false, 'illegal'); continue; }
    } else {
      const pos = i.positionOf(r.personId);
      if (count(pos) <= (i.minByPosition[pos] ?? 0)) {
        const fill = i.roster.find((id) => !keep.has(id) && i.positionOf(id) === pos);
        if (fill === undefined) { out(false, 'illegal'); continue; }
        swap = fill;
      } else swap = i.roster.find((id) => !keep.has(id) && id !== r.personId && !protectedIds.has(id)) ?? null;
    }
    const finalSay = voice.authority === 'decide';
    const chance = personnel.voiceChance(r.strength, { relationship: voice.relationship, finalSay, departmentAgrees: false, legal: true });
    const granted = finalSay || stream(voice.seed, STREAM_CUTDOWN_VOICE, [voice.season, r.personId]).chance(chance);
    const standing = finalSay ? 0 : personnel.standingChange(r.strength, false, 'pending');
    if (!granted) { out(false, 'overruled', standing); continue; }
    if (r.ask === 'keep') {
      if (swap !== null && keep.size >= i.limit) keep.delete(swap);
      keep.add(r.personId);
    } else {
      keep.delete(r.personId);
      if (swap !== null) keep.add(swap);
    }
    protectedIds.add(r.personId);
    out(true, finalSay ? 'final_say' : 'persuaded', standing);
  }
  return { keep: i.roster.filter((id) => keep.has(id)), outcomes };
}
