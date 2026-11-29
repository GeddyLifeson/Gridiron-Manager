// The user's teaching checks in a practice he leads (D7.3.1, E9.1.3 case 2, H3.6.2 rule 1). He has no
// teaching value: each period he runs is judged on his own choices against hidden truth, never against
// the staff's estimates, and the share of checks passed becomes his term for that period (practice gains,
// H3.5.1) and, summed over the season by room, for his players' development year (world turnover
// teaching.ts). Two checks can be made from a plan today:
// - drill aimed: for each player in the period, a drill trains one of his true weakest coached
//   techniques (the bottom `WEAK_SHARE` of them by true value);
// - correction: each player he flags for correction truly needs it most in the drilled technique (his
//   drilled techniques sit below his own average by more than the period's middle player's do).
// Coaching points (D7.3.2) are not part of a practice plan yet, so that check is not made.
// Decisions (ASSUMPTION; the size of the coach effect itself is now bounded by facts/coach-effect.json, but
// these two choices have no source):
// - DRILL_ATTRIBUTES is the author's reading of the H3.6.2 drill techniques against the D3 attribute lists.
// - WEAK_SHARE 1/3: "a real weakness" is the bottom third of what his position coach teaches him.
import { development, practice as pr } from '@gm/league';
import type { AttributeId } from '@gm/schema';
import { loop, turnover } from '@gm/world';

/** H3.6.2 drill technique labels (league practice data) to the D3 attributes they train. */
export const DRILL_ATTRIBUTES: Readonly<Record<string, readonly AttributeId[]>> = {
  get_off: ['snap_count_get_off', 'get_off', 'punt_get_off_time'],
  hand_use: ['hand_use_in_protection', 'hand_moves'],
  pass_block: ['pass_set', 'anchor', 'mirror', 'pass_protection_technique', 'tight_end_pass_protection', 'stunt_pickup'],
  pass_rush: ['power_rush', 'hand_moves', 'speed_rush_and_bend', 'speed_to_power', 'inside_counter', 'stunt_execution'],
  tackling: ['tackling', 'pursuit_angle'],
  ball_security: ['ball_security', 'strip_technique'],
  route_running: ['route_running_short', 'route_running_intermediate', 'route_running_deep', 'route_running_backfield', 'release_against_press', 'release_from_the_line', 'route_pace_and_stems'],
  man_coverage: ['press_technique', 'backpedal_and_transition', 'man_coverage_off', 'man_coverage_trail', 'man_coverage_backs_and_tight_ends', 'man_coverage_tight_ends_and_slots'],
  hands: ['hands', 'contested_catch', 'catching_punts', 'catching_kickoffs'],
  throwing_footwork: ['footwork_and_drop', 'release_time'],
  run_block: ['inline_run_blocking', 'zone_run_blocking', 'gap_run_blocking', 'combination_blocks', 'lead_blocking', 'finish', 'second_level_blocking'],
  block_shedding: ['block_shedding', 'taking_on_blocks', 'two_gap_control', 'double_team_anchor'],
};

/** The bottom share of a player's coached techniques that count as a real weakness (ASSUMPTION). */
export const WEAK_SHARE = 1 / 3;

const TECHNIQUE_CLASSES: ReadonlySet<string> = new Set(['closedTechnique', 'openTechnique']);

/** A player's coached technique attributes (D7.3.1 room, D7.1.2 technique classes). */
function techniquesOf(position: string): readonly AttributeId[] {
  return development.COACHED[development.familyOf(position)].filter((a) => TECHNIQUE_CLASSES.has(development.DEV_CLASS[a]));
}

/** The attributes a period's drills train. */
export function drilledAttributes(per: pr.Period): Set<AttributeId> {
  const out = new Set<AttributeId>();
  for (const d of per.drills ?? []) for (const t of pr.drill(d).techniques) for (const a of DRILL_ATTRIBUTES[t] ?? []) out.add(a);
  return out;
}

/** Players in an individual or group period, as the resolver gathers them (depth slots of its groups and sides). */
export function periodPlayers(ctx: pr.AssignContext, per: pr.Period): string[] {
  const ids = new Set<string>();
  for (const g of per.groups) for (const id of ctx.depth[g] ?? []) ids.add(id);
  for (const side of ['offense', 'defense', 'special_teams'] as const) if (per.groups.includes(side)) for (const pos of ctx.shapes[side]) for (const id of ctx.depth[pos] ?? []) ids.add(id);
  return [...ids].sort();
}

export interface PeriodChecks {
  readonly checks: number;
  readonly passed: number;
  /** By room (schema `PositionGroup`): the checks made on that room's players. */
  readonly rooms: Readonly<Record<string, turnover.RoomChecks>>;
}

const NONE: PeriodChecks = { checks: 0, passed: 0, rooms: {} };

/** True value of a player's drilled techniques against his own coached-technique average (negative = weak there). */
function drilledGap(attrs: Readonly<Record<string, number>>, own: readonly AttributeId[], drilled: ReadonlySet<AttributeId>): number | null {
  const hit = own.filter((a) => drilled.has(a));
  if (hit.length === 0 || own.length === 0) return null;
  const mean = own.reduce((s, a) => s + (attrs[a] ?? 0), 0) / own.length;
  return hit.reduce((s, a) => s + (attrs[a] ?? 0), 0) / hit.length - mean;
}

/**
 * The checks of one period the user leads, judged against the players' true attributes. A period with no
 * drills, or one he does not lead, makes no checks (E9.1.3 case 3: the constant term).
 */
export function userPeriodChecks(world: loop.LiveWorld, ctx: pr.AssignContext, per: pr.Period): PeriodChecks {
  if (!per.leader.user || !per.drills?.length) return NONE;
  const drilled = drilledAttributes(per);
  const rooms: Record<string, { checks: number; passed: number }> = {};
  let checks = 0, passed = 0;
  const add = (room: string | null, ok: boolean) => {
    checks++; if (ok) passed++;
    if (room === null) return;
    const r = (rooms[room] ??= { checks: 0, passed: 0 });
    r.checks++; if (ok) r.passed++;
  };
  const gaps = new Map<string, number | null>();
  const roomOf = new Map<string, string | null>();
  for (const id of periodPlayers(ctx, per)) {
    const p = world.people.get(Number(id))?.playing;
    if (!p) continue;
    const own = techniquesOf(p.position);
    roomOf.set(id, turnover.roomOf(p.position));
    gaps.set(id, drilledGap(p.attributes, own, drilled));
    if (own.length === 0) continue;
    const weakest = [...own].sort((a, b) => (p.attributes[a] ?? 0) - (p.attributes[b] ?? 0) || (a < b ? -1 : 1)).slice(0, Math.max(1, Math.ceil(own.length * WEAK_SHARE)));
    add(roomOf.get(id)!, weakest.some((a) => drilled.has(a)));
  }
  const known = [...gaps.values()].filter((g): g is number => g !== null).sort((a, b) => a - b);
  const middle = known.length ? known[Math.floor((known.length - 1) / 2)]! : 0;
  for (const id of per.corrections ?? []) {
    if (!gaps.has(id)) continue;
    const g = gaps.get(id)!;
    add(roomOf.get(id) ?? null, g !== null && g < middle);
  }
  return { checks, passed, rooms };
}

/** The user's period term on the practice scale (H3.5.1, 0.8 to 1.2) from the D7.3.1 term his checks earn (25 to 75). */
export function practiceTermOf(share: number | null): number {
  const term = development.userTeachingTerm(development.devNumbers(), share);
  const lo = pr.P('teaching_term_min'), hi = pr.P('teaching_term_max');
  return lo + (hi - lo) * (term / 100);
}
