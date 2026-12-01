// The Interact stage of the tick (J1.3.1, J6.1.2, J6.2.1, J6.3.1): opens the engagement contests
// between blockers and the defenders they reach, steps each one a tick, and ends it at a bound. The
// contest folder is the library; this file is the stage that runs it on bodies.
//
// What it does each live tick, in a fixed order (J13.3.2):
//   1. Every open contest, in the order it was opened: `A` moves one step of J6.1.2 from the two
//      players' effective z (J6.1.1) and one standard normal from the pair's `contest` stream, keyed
//      [game, play, lowerPlayerId, higherPlayerId, type] (J13.2.1). At A = -1 the defender is free; at
//      A = +1 he is out of the play for the recovery time. A pass rusher held past the counter
//      threshold tries his counter once (J6.2.1). A winning run block moves the defender (J6.3.1).
//   2. Every free blocker, slots 0 to 21: the nearest opponent whose body circle he has reached
//      becomes his contest, or, when a teammate already has that man, he joins as help (J6.2.3, J6.3.2).
// Between the bounds `A` caps the defender's speed through the movement module's engagement limit
// (J2.1.1 step 6): `speedAllowed = vDefender * g(A)`.
//
// Not built here, and said so in the handoff: the technique matrix and leverage terms of J6.1.1 (both
// are 0), stunts, chips, blocks in space as event contests, releases and separation (J6.4), the catch
// point (J6.5). Tackles and ball security belong to the carrier module (WP-21).
import {
  BEHAVIORS, MOVE_MODES, SLOT_COUNT, SLOTS_PER_TEAM, TICK_S, issToZ, roundSimS, roundYd,
  type Behavior, type ContestInstance, type ContestType, type EngagementParams, type TickWorld,
} from '@gm/schema';
import { dCos, dSin, dSqrt } from '../dmath.ts';
import type { Contests } from '../contest/index.ts';
import type { EngagementLimit } from '../kinematics/index.ts';
import type { PlayStage } from '../tick/loop.ts';
import { repeatOdds } from '../tick/repeat.ts';
import { normalCdf } from '../ball/kicks.ts';
import { tickResolverParams, type TickResolverParams } from './params.ts';
import { NOT_IN_PROTECTION, type ProtectionBinding } from '../protection/bind.ts';

const DOWN = MOVE_MODES.indexOf('down');
const code = (b: Behavior): number => BEHAVIORS.indexOf(b);
// The snapper of a kicking unit protects after the snap (F12; vocabulary `snapper`: "Snap, then protect or cover").
const PASS_BLOCKERS = new Set([code('passSet'), code('protectKick'), code('snapper')]);
const RUSHERS = new Set([code('passRush'), code('blitz')]);
const PULL = code('pull');
const CARRIER = code('ballCarrier'), QB = code('quarterback');
const RUN_BLOCKERS = new Set([code('runBlock'), PULL, code('returnBlock'), code('kickReturnBlock')]);
const RUN_BLOCK = code('runBlock');
const COVERING = new Set([code('kickCoverage'), code('gunner')]);

// D3 grades behind each side of a block (J6.2.1, J6.3.1 inputs). Equal weights until the technique matrix exists.
// Each side is a list of technique mixes, one per kind of player the D3 lists feed into that contest, and a man plays
// the block with the best of them (techniqueZ): a lineman's pass set, a back's pass protection (D3.3.1), a tight
// end's (D3.4.2); a lineman's rush, a backer's or a defensive back's blitz technique (D3.7.1, D3.8.1); a tackle's
// two-gap or one-gap play, an end's edge setting (D3.6.2), a backer's taking on blocks, a corner's run support.
// Before this every man read the lineman's mix, so a generated back blocked a blitz with pass-set grades drawn about
// 20 and a generated tackle took on blocks with a linebacker grade drawn about 20 (scripts/world-team-probe.ts).
// A man at one level everywhere (the placeholder roster) gives exactly the old value.
// Pad level is the leverage term of a run block (D3 universal attribute, J6.1.1 mLeverage: "the low man wins"). It
// enters as an equal-weight attribute of the mix, so a player strong everywhere answers exactly as before and pad
// level alone moves a run block a quarter of the way a whole run-block skill does. The weight is an Assumption:
// no public source grades pad level per player (research/tuning/dead-skills.md).
export type TechniqueMixes = readonly (readonly string[])[];
const PASS_BLOCK_ATTRS: TechniqueMixes = [['pass_set', 'anchor', 'mirror', 'hand_use_in_protection'], ['pass_protection_technique'], ['tight_end_pass_protection']];
const PASS_RUSH_ATTRS: TechniqueMixes = [['get_off', 'power_rush', 'hand_moves', 'speed_rush_and_bend'], ['blitz_technique']];
export const RUN_BLOCK_ATTRS: TechniqueMixes = [
  ['zone_run_blocking', 'gap_run_blocking', 'play_strength', 'pad_level'], ['inline_run_blocking', 'combination_blocks', 'play_strength', 'pad_level'],
  ['lead_blocking', 'play_strength'], ['stalk_blocking', 'play_strength'],
];
export const RUN_DEFENSE_ATTRS: TechniqueMixes = [
  ['block_shedding', 'taking_on_blocks', 'play_strength', 'pad_level'], ['block_shedding', 'two_gap_control', 'play_strength', 'pad_level'],
  ['block_shedding', 'one_gap_penetration', 'play_strength', 'pad_level'], ['block_shedding', 'edge_setting', 'play_strength', 'pad_level'],
  ['block_shedding', 'run_support', 'play_strength', 'pad_level'],
];
/** The best of a man's technique mixes, each the mean z of its grades (`zOf` reads one grade). */
export function techniqueZ(mixes: TechniqueMixes, zOf: (attr: string) => number): number {
  let best = -Infinity;
  for (const m of mixes) { let sum = 0; for (const a of m) sum += zOf(a); const z = sum / m.length; if (z > best) best = z; }
  return best;
}
const COUNTER_ATTR = 'inside_counter';

export interface Interact {
  readonly stage: PlayStage;
  /** Hand this to `createMovement({ engagementLimit })`. */
  readonly limit: EngagementLimit;
  /** Hand this to `createMovement({ slipping })`: true for a defender in the free time after he shed a block. */
  readonly slipping: (world: TickWorld, slot: number) => boolean;
  /**
   * Call before the loop's `begin`. `startAdvantage(blockerSlot, defenderSlot)` gives the J5.6.1
   * get-off term for the first contest of a defender; null when the play has no snap count.
   */
  setPlay(contests: Contests, startAdvantage: ((blocker: number, defender: number) => number) | null, puntShield?: boolean, holePy?: number | null): void;
  /** True while contest `index` of `world.contests` is still being fought. */
  isOpen(index: number): boolean;
  /**
   * The play's bound protection (F5, J5.4.2), or null for none. Call after `setPlay`. With one, a pass blocker in it
   * takes only the man, the gap or the scan list the binding gave him until he is let go to look for work
   * (J6.2.3), and a rusher nobody has runs free unless a blocker with no work reaches him late (J6.2.4).
   * `passer` answers the slot of the passer in the pocket, or -1: unblocked pressures are noted against him, and a run
   * blocker who takes a man while the passer holds the ball (play action) takes him in pass protection.
   */
  setProtection(binding: ProtectionBinding | null, passer: (() => number) | null): void;
  /** Call after `setPlay`: true for an offensive slot whose run-block scheme is duo (J6.3.2 the double stays until the linebacker shows). */
  setDuo(isDuo: ((slot: number) => boolean) | null): void;
  /** Marks the blockers whose assignment is a zone scheme (1 wide zone, 2 inside or split zone, 0 other): their run blocks take `runZone.wideZ` or `runZone.insideZ` (reach blocks fail more often than the base rate says). */
  setZone(zoneKind: ((slot: number) => number) | null): void;
  /** The football-lang block target of an offensive slot under the bound protection (`Ctx.blockTarget`). */
  blockTarget(world: TickWorld, slot: number): number;
}

export function createInteract(): Interact {
  let contests: Contests | null = null;
  let startAdvantage: ((blocker: number, defender: number) => number) | null = null;
  let p: TickResolverParams | null = null;
  const open: boolean[] = [], interior: boolean[] = [], held: number[] = [], countered: boolean[] = [];
  const freeUntil = new Int32Array(SLOT_COUNT), everEngaged = new Uint8Array(SLOT_COUNT);
  // Where each man stood at the snap, across the field: a puller blocks only once he is on his way (see tryOpen).
  const snapY = new Float64Array(SLOT_COUNT);
  let binding: ProtectionBinding | null = null, passer: (() => number) | null = null;
  let duoOf: ((slot: number) => boolean) | null = null, zoneOf: ((slot: number) => number) | null = null;
  // The designed run's hole across the field (play frame), or null: run-block leverage before the hand-off.
  let holeAt: number | null = null;
  // J6.3.4: the front's movement this play, -1 or +1 across the field (play frame), or 0 for none; drawn at the snap.
  let lineMove = 0;
  const snapDepth = new Float64Array(SLOT_COUNT);
  // Per defender: 1 once an unblocked pressure was noted for him this play.
  const freeNoted = new Uint8Array(SLOT_COUNT);
  /** `beaten[blocker * SLOT_COUNT + coverMan]`: this blocker's hold-up of this cover man is over for the play. */
  const beaten = new Uint8Array(SLOT_COUNT * SLOT_COUNT);
  /** J9.4.3: this rusher has already slipped past a punt-shield protector this play (he is in space, at speed). */
  const slipped = new Uint8Array(SLOT_COUNT);
  /** J6.1.2 the tick the carrier got past this run-blocked defender (downfield of him), or -1 while he has not. */
  const pastTick = new Int32Array(SLOT_COUNT);
  /** The play is a punt: the shield's protectors can whiff on their man (J9.4.3 protection breakdown). */
  let puntShield = false;

  const isDown = (w: TickWorld, s: number): boolean => w.players.moveMode[s] === DOWN || w.tick < w.players.onGroundUntilTick[s]!;
  const meanZ = (w: TickWorld, s: number, mixes: TechniqueMixes): number => {
    const a = w.slots[s]!.player.attributes;
    return techniqueZ(mixes, (k) => issToZ(a[k] ?? 50));
  };
  /** J6.1.1 effective z. The fatigue penalty is refreshed here so every reader of `dFatigueZ` sees this tick's value. */
  const zEff = (w: TickWorld, s: number, attrs: TechniqueMixes): number => {
    const c = contests!, pl = w.players;
    pl.dFatigueZ[s] = c.fatiguePenaltyZ(pl.fatigueNow[s]!);
    return c.math.effectiveZ({ zAttr: meanZ(w, s, attrs), dFatigue: pl.dFatigueZ[s]!, dInjury: pl.dInjuryZ[s]!, dKnowledge: pl.dKnowledgeZ[s]!, mTechnique: 0, mLeverage: 0 });
  };
  /** J6.3.2: an unblocked second-level defender has come within `combo.commitYd` of the helper on a double. */
  const linebackerAtLevel = (w: TickWorld, h: number, d: number, q: TickResolverParams): boolean => {
    const pl = w.players, side = w.slots[h]!.side, reach = q['combo.commitYd']!, onLine = q['combo.onLineYd']!;
    for (let e = 0; e < SLOT_COUNT; e++) {
      if (e === d || w.slots[e]!.side === side || pl.engagement[e]! >= 0 || isDown(w, e)) continue;
      if ((pl.posX[e]! - w.frame.originX) * w.frame.attackDir <= onLine) continue;
      // Committed: coming downhill at the double, not sitting at his depth.
      if (-pl.velX[e]! * w.frame.attackDir < q['combo.commitSpeedYps']!) continue;
      if (gap(w, h, e) <= reach) return true;
    }
    return false;
  };
  /**
   * J6.3.1 leverage at contact, "who has the play-side shoulder" (the `mLeverage` term of J6.1.1 for run blocks): the
   * blocker's lateral offset from his man toward the runner's track, in body widths, clipped to one, times
   * `runLev.zPerSide`. A down block or a kick-out puts the blocker between the man and the runner (plus); a reach on a
   * man shaded to the play side puts him behind (minus); head-up is even. The runner is the offence's ball carrier, or
   * before the hand-off the play's designed hole (the blockers block for where the play goes, not for the back's first
   * step), else the man whose job is to carry it, projected `runLev.leadS` ahead. Before this every run block was
   * played head-up: down blocks had no angle (part 4: centre and back-side tackle lost at A -0.7 on power). Projecting
   * the back before the hand-off gave every down block on a counter the wrong side (the back steps away first), so the
   * down-blocked 3-technique won the angle and shed onto the back as he crossed (part 9: counter stuffed 36%).
   */
  const runLeverage = (w: TickWorld, o: number, d: number, q: TickResolverParams): number => {
    const pl = w.players, k = q['runLev.zPerSide']!;
    if (k === 0) return 0;
    let r = -1;
    for (let s = 0; s < SLOT_COUNT; s++) { if (pl.hasBall[s] === 1) { r = s; break; } }
    if (r < 0 || w.slots[r]!.side !== w.slots[o]!.side || pl.behavior[r] === QB) {
      for (let s = 0; s < SLOT_COUNT; s++) if (w.slots[s]!.side === w.slots[o]!.side && pl.behavior[s] === CARRIER) { r = s; break; }
    }
    if (r < 0 || w.slots[r]!.side !== w.slots[o]!.side) return 0;
    const ty = pl.hasBall[r] !== 1 && holeAt !== null ? w.frame.originY + holeAt * w.frame.attackDir : pl.posY[r]! + pl.velY[r]! * q['runLev.leadS']!;
    const toward = ty - pl.posY[d]!;
    const width = w.slots[o]!.movement.bodyRadiusYd + w.slots[d]!.movement.bodyRadiusYd;
    let side = (pl.posY[o]! - pl.posY[d]!) / width;
    side = side > 1 ? 1 : side < -1 ? -1 : side;
    // A runner coming straight at the man gives no side; full weight once he is a body width off.
    let wgt = (toward < 0 ? -toward : toward) / width; wgt = wgt > 1 ? 1 : wgt;
    return k * side * (toward >= 0 ? 1 : -1) * wgt;
  };
  const gap = (w: TickWorld, a: number, b: number): number => {
    const pl = w.players, dx = pl.posX[a]! - pl.posX[b]!, dy = pl.posY[a]! - pl.posY[b]!;
    return dSqrt(dx * dx + dy * dy) - w.slots[a]!.movement.bodyRadiusYd - w.slots[b]!.movement.bodyRadiusYd;
  };
  const paramsOf = (i: number, c: ContestInstance): EngagementParams =>
    c.type === 'passBlock' ? contests!.passRush.engagement(interior[i] ? 'interior' : 'edge') : contests!.runBlock.engagement('oneGap');

  const close = (w: TickWorld, i: number): void => {
    const c = w.contests[i]!, pl = w.players;
    open[i] = false;
    if (pl.engagement[c.offenseSlot] === i) pl.engagement[c.offenseSlot] = -1;
    if (pl.engagement[c.defenseSlot] === i) pl.engagement[c.defenseSlot] = -1;
    for (const h of c.helperSlots) if (pl.engagement[h] === i) pl.engagement[h] = -1;
    c.helperSlots.length = 0;
  };

  const won = (w: TickWorld, i: number, winner: number, loser: number): void => {
    const c = w.contests[i]!;
    w.emit({
      type: 'contest', t: roundSimS((w.tick + 1) * TICK_S), contest: c.type, winnerId: w.slots[winner]!.playerId, loserId: w.slots[loser]!.playerId,
      spot: { x: roundYd(w.players.posX[c.defenseSlot]!), y: roundYd(w.players.posY[c.defenseSlot]!) },
    });
    close(w, i);
  };

  /**
   * S5.2.2 (MA-95, MA-96): a block contest has no single chance to scale, so a correction acts on the walk's chance of
   * reaching the corrected man's losing edge, tick by tick (a hazard; for a per-tick chance this small the odds ratio
   * and the hazard ratio agree). With odds ratio F = `repeatOdds(lost_<type>)` below 1, a step that reaches his edge
   * keeps the loss with chance F and otherwise he holds on: the block ends level, nobody beaten. With F above 1 (a
   * hesitant man), a step that did not reach his edge loses anyway with chance h = p (F - 1) / (1 + p (F - 1)), where p
   * is the step's own chance of reaching it, so the tick's odds of the loss are F times the plain odds. Draws come from
   * the contest stream on their own key, only for a man who carries such a correction.
   */
  const repeatStream = (w: TickWorld, s: number, type: string) => w.streams('contest', [w.situation.gameId, w.situation.playNumber, w.slots[s]!.playerId, w.tick, `${type}.repeat`]);
  const heldOn = (w: TickWorld, i: number, loser: number): boolean => {
    const keep = repeatOdds(w.slots[loser]!, `lost_${w.contests[i]!.type}`);
    return keep < 1 && repeatStream(w, loser, w.contests[i]!.type).uniform() >= keep;
  };
  /** True when the hesitant man `s` loses this tick although the walk did not reach his edge (`edge` -1 offense, +1 defense). */
  const extraLoss = (w: TickWorld, i: number, s: number, edge: number, before: number, dz: number, ep: EngagementParams): boolean => {
    const f = repeatOdds(w.slots[s]!, `lost_${w.contests[i]!.type}`);
    if (f <= 1) return false;
    const mean = before + ep.kappa * dz * TICK_S - ep.lambda * before * TICK_S, sd = ep.sigma * dSqrt(TICK_S);
    if (!(sd > 0)) return false;
    const pReach = edge < 0 ? normalCdf((-1 - mean) / sd) : 1 - normalCdf((1 - mean) / sd);
    const x = pReach * (f - 1), h = x / (1 + x);
    return h > 0 && repeatStream(w, s, `${w.contests[i]!.type}.extra`).uniform() < h;
  };

  const step = (w: TickWorld, i: number, q: TickResolverParams): void => {
    const c = w.contests[i]!, o = c.offenseSlot, d = c.defenseSlot, pl = w.players, lib = contests!;
    // A protector on a kicking unit who has gone to cover the kick has let go of his man: the block is over.
    if (isDown(w, o) || isDown(w, d) || pl.hasBall[o] === 1 || pl.hasBall[d] === 1 || gap(w, o, d) > q['interact.breakGapYd']! || COVERING.has(pl.behavior[o]!)) { close(w, i); return; }
    // Help that has drifted off or gone down stops counting; the contest itself goes on.
    for (let k = c.helperSlots.length - 1; k >= 0; k--) {
      const h = c.helperSlots[k]!;
      if (isDown(w, h) || gap(w, h, d) > q['interact.breakGapYd']!) { if (pl.engagement[h] === i) pl.engagement[h] = -1; c.helperSlots.splice(k, 1); }
    }
    const pass = c.type === 'passBlock';
    // The players' own difference is scaled by the contest's rating response; help is a fact of numbers, not of skill, and is not.
    let dz = (pass ? lib.passRush.skillGain() : lib.runBlock.skillGain()) * (zEff(w, o, pass ? PASS_BLOCK_ATTRS : RUN_BLOCK_ATTRS) - zEff(w, d, pass ? PASS_RUSH_ATTRS : RUN_DEFENSE_ATTRS));
    if (!pass) dz += lib.runBlock.skillGain() * runLeverage(w, o, d, q);
    if (!pass && zoneOf !== null) { const zk = duoOf !== null && duoOf(o) ? 3 : zoneOf(o); if (zk !== 0) { const onLine = (pl.posX[d]! - w.frame.originX) * pl.attackDir[o]! < q['runZone.lineYd']!; dz += (zk === 1 ? q['runZone.wideZ']! : zk === 3 ? q['runZone.duoZ']! : q['runZone.insideZ']!) * (onLine ? q['runZone.lineScale']! : 1); } }
    if (c.helperSlots.length > 0) dz += pass ? lib.passRush.helpZ('double', (w.tick - c.startedTick) * TICK_S) : lib.runBlock.comboZ();
    // Exactly one normal per open contest per tick, whatever happens next.
    const before = c.advantage, ep = paramsOf(i, c);
    let a = lib.math.stepEngagement(before, dz, ep, c.stream.normal());
    // J6.3.2 the climb: a run-block double lets its helper go to the second level once the double is winning or the
    // linebacker has committed to the blockers' side (shown at the level of the double). Without this the helper
    // stayed on the down lineman all play and the linebackers were never blocked.
    if (!pass && c.helperSlots.length > 0) {
      for (let k = c.helperSlots.length - 1; k >= 0; k--) {
        const h = c.helperSlots[k]!;
        if (!lib.runBlock.comboShouldClimb(a, ((duoOf === null || !duoOf(h)) || (w.tick - c.startedTick) * TICK_S >= q['combo.climbMinS']!) && linebackerAtLevel(w, h, d, q))) continue;
        if (pl.engagement[h] === i) pl.engagement[h] = -1;
        c.helperSlots.splice(k, 1);
        beaten[h * SLOT_COUNT + d] = 1;
        w.emit({ type: 'detail', t: roundSimS(w.tick * TICK_S), code: 'combo_climb', playerIds: [w.slots[h]!.playerId], spot: null, value: null });
      }
    }
    if (pass && !countered[i]) {
      held[i] = lib.passRush.counterClock(a, held[i]!);
      if (lib.passRush.counterReady(held[i]!)) {
        countered[i] = true;
        const r = lib.passRush.resolveCounter(a, issToZ(w.slots[d]!.player.attributes[COUNTER_ATTR] ?? 50), c.stream);
        a = r.advantage;
        if (r.won) w.emit({ type: 'detail', t: roundSimS((w.tick + 1) * TICK_S), code: 'interact.counter', playerIds: [w.slots[d]!.playerId], spot: null, value: null });
      }
    }
    c.advantage = a;
    // A block on a man covering a kick is a hold-up, not a sustained block (F12): in the open field a blocker cannot
    // stay on a man running past him without holding. The cover man is off it after `interact.coverHoldS`, later when
    // the blocker is winning and sooner when he is losing, and that blocker does not get him a second time.
    if (!pass && COVERING.has(pl.behavior[d]!) && a > -1 && a < 1 && (w.tick - c.startedTick) * TICK_S >= q['interact.coverHoldS']! * (1 + a)) {
      freeUntil[d] = w.tick + Math.round(q['interact.shedFreeS']! / TICK_S);
      beaten[o * SLOT_COUNT + d] = 1;
      for (let k = 0; k < c.helperSlots.length; k++) beaten[c.helperSlots[k]! * SLOT_COUNT + d] = 1;
      close(w, i);
      return;
    }
    // J6.1.2 the same for a run-blocked defender the carrier has run past: once the ball is downfield of him he turns to
    // chase, and a blocker cannot keep a man running away from him behind the play without holding. Before this a
    // lineman stayed locked up until the walk ended, so linemen made 90% of their run tackles behind the line and
    // almost none 3-9 yards downfield (sim 18% / 2% of those tackles v real 36% / 17%, part 53).
    if (!pass && !COVERING.has(pl.behavior[d]!) && a > -1 && a < 1) {
      const r = w.ball.kind === 'held' ? w.ball.carrierSlot : -1;
      if (r >= 0 && w.slots[r]!.side === w.slots[o]!.side && ((pl.posX[r]! - pl.posX[d]!) * pl.attackDir[o]! > q['interact.pastYd']! || awayFrom(w, r, d, q))) {
        if (pastTick[d]! < 0) pastTick[d] = w.tick;
        if ((w.tick - pastTick[d]!) * TICK_S >= q['interact.pastHoldS']! * (1 + a)) {
          freeUntil[d] = w.tick + Math.round(q['interact.shedFreeS']! / TICK_S);
          beaten[o * SLOT_COUNT + d] = 1;
          for (let k = 0; k < c.helperSlots.length; k++) beaten[c.helperSlots[k]! * SLOT_COUNT + d] = 1;
          close(w, i);
          return;
        }
      } else pastTick[d] = -1;
    }
    if (a > -1 && a < 1) { if (extraLoss(w, i, o, -1, before, dz, ep)) a = -1; else if (extraLoss(w, i, d, 1, before, dz, ep)) a = 1; }
    if ((a <= -1 && heldOn(w, i, o)) || (a >= 1 && heldOn(w, i, d))) { close(w, i); return; }
    if (a <= -1) { freeUntil[d] = w.tick + Math.round(q['interact.shedFreeS']! / TICK_S); won(w, i, d, o); return; }
    if (a >= 1) { pl.onGroundUntilTick[d] = w.tick + 1 + Math.round((pass ? q['interact.passWonRecoveryS']! : q['interact.wonRecoveryS']!) / TICK_S); won(w, i, o, d); return; }
    if (!pass && a > 0) {
      // J6.3.1: the blocker moves the defender along the block's direction, taken here as blocker to defender.
      const dx = pl.posX[d]! - pl.posX[o]!, dy = pl.posY[d]! - pl.posY[o]!, len = dSqrt(dx * dx + dy * dy);
      if (len > 0) { const m = lib.runBlock.displacementYps(a) * TICK_S / len; pl.posX[d] = pl.posX[d]! + dx * m; pl.posY[d] = pl.posY[d]! + dy * m; }
    }
    // Two men locked up are bodies (J6.1.2): a blocker does not run through his man, and a defender working
    // through a block carries the blocker with him. The blocker is the one moved, back to contact.
    standOff(w, o, d);
    for (let k = 0; k < c.helperSlots.length; k++) standOff(w, c.helperSlots[k]!, d);
  };

  /**
   * F8.6.2 rules 3-4 pursuit over the top: a run-blocked defender with the carrier outside the box and running away from
   * him across the field is let go the same way as one the carrier has run past. A blocker cannot keep a man flowing to
   * the ball from a position behind the play without holding him; before this linebackers on the far side of a toss
   * stayed locked up 10+ yd from the ball for 2 s and made 6.5% of toss tackles (perimeter runs part 6).
   */
  const awayFrom = (w: TickWorld, r: number, d: number, q: TickResolverParams): boolean => {
    const pl = w.players, dy = pl.posY[r]! - pl.posY[d]!, side = dy < 0 ? -1 : 1;
    return lateral(w, r) > q['interact.awayBoxYd']! && dy * side > q['interact.awayYd']! && pl.velY[r]! * side > q['interact.awayYps']!;
  };

  const standOff = (w: TickWorld, o: number, d: number): void => {
    const pl = w.players, dx = pl.posX[o]! - pl.posX[d]!, dy = pl.posY[o]! - pl.posY[d]!, len = dSqrt(dx * dx + dy * dy);
    const min = w.slots[o]!.movement.bodyRadiusYd + w.slots[d]!.movement.bodyRadiusYd;
    if (len >= min) return;
    if (len > 0) { pl.posX[o] = pl.posX[d]! + (dx / len) * min; pl.posY[o] = pl.posY[d]! + (dy / len) * min; }
    else pl.posX[o] = pl.posX[d]! - min * pl.attackDir[o]!;
  };

  const lateral = (w: TickWorld, s: number): number => { const y = w.players.posY[s]! - w.frame.originY; return y < 0 ? -y : y; };
  const centres = (w: TickWorld, a: number, b: number): number => {
    const dx = w.players.posX[a]! - w.players.posX[b]!, dy = w.players.posY[a]! - w.players.posY[b]!;
    return dSqrt(dx * dx + dy * dy);
  };
  /** True when no other free pass protector is nearer rusher `d` than `b` is. A tie goes to the man nearer the ball. */
  const ownsRusher = (w: TickWorld, b: number, d: number): boolean => {
    const pl = w.players, side = w.slots[b]!.side, mine = centres(w, b, d);
    for (let o = 0; o < SLOT_COUNT; o++) {
      if (o === b || w.slots[o]!.side !== side || !PASS_BLOCKERS.has(pl.behavior[o]!) || pl.engagement[o]! >= 0 || pl.hasBall[o] === 1 || isDown(w, o)) continue;
      const his = centres(w, o, d);
      if (his < mine || (his === mine && lateral(w, o) < lateral(w, b))) return false;
    }
    return true;
  };
  /** True when a free opponent within `rangeYd` of protector `b` is his to block. */
  const hasOwnRusher = (w: TickWorld, b: number, rangeYd: number): boolean => {
    const pl = w.players, side = w.slots[b]!.side;
    for (let d = 0; d < SLOT_COUNT; d++) {
      if (w.slots[d]!.side === side || pl.engagement[d]! >= 0 || pl.hasBall[d] === 1 || isDown(w, d)) continue;
      if (centres(w, b, d) <= rangeYd && ownsRusher(w, b, d)) return true;
    }
    return false;
  };

  // ---- The bound protection (F5, J5.4.2, J6.2.4).
  const depthOf = (w: TickWorld, d: number): number => (w.players.posX[d]! - w.frame.originX) * w.frame.attackDir;
  const lateralOf = (w: TickWorld, d: number): number => (w.players.posY[d]! - w.frame.originY) * w.frame.attackDir;
  /** He is rushing: across the line, or closing on it from depth. */
  const coming = (w: TickWorld, d: number, q: TickResolverParams): boolean => {
    if (isDown(w, d)) return false;
    const px = depthOf(w, d), closing = -w.players.velX[d]! * w.frame.attackDir;
    // On the line he is a rusher until he backs off it; from depth he is one when he closes on it.
    if (px <= q['interact.onLineDepthYd']!) return closing > -q['interact.comingYps']!;
    return px <= q['interact.comingDepthYd']! && closing > q['interact.comingYps']!;
  };
  const lookingForWork = (w: TickWorld): boolean => contests !== null && contests.passRush.slideHelpReady((w.tick + 1) * TICK_S);
  /**
   * Who blocker `b` has right now under the binding: a world slot; -1 nobody, free to help; -2 nobody yet, waiting
   * (a back whose scan has not shown a rusher); -3 he is not in the protection.
   */
  const assigned = (w: TickWorld, b: number, q: TickResolverParams): number => {
    if (binding === null || b >= binding.man.length) return NOT_IN_PROTECTION;
    const m = binding.man[b]!;
    if (m === NOT_IN_PROTECTION) return NOT_IN_PROTECTION;
    const z = binding.zone[b];
    const slides = z !== null && z !== undefined;
    // His man, while he comes. A man blocker waits on him until the look-for-work time (J6.2.3); a slide man
    // has the gap, not the man, so he lets a dropper go at once.
    if (m >= 0 && !isDown(w, m) && (coming(w, m, q) || w.players.engagement[b]! >= 0 || (!slides && !lookingForWork(w)))) return m;
    if (m >= 0 && !slides) return -1;
    const list = binding.scan[b];
    if (list !== null && list !== undefined) {
      // F5.5.1: the first on his list who comes; with two coming he has the inside one.
      for (let i = 0; i < list.length; i++) if (coming(w, list[i]!, q) && everEngaged[list[i]!] === 0) return list[i]!;
      return lookingForWork(w) ? -1 : -2;
    }
    if (slides) {
      // F5.4.1: whoever enters his gap, the nearest the line first.
      let best = -1, bestPx = Infinity;
      for (let d = SLOTS_PER_TEAM; d < SLOT_COUNT; d++) {
        if (!coming(w, d, q) || w.players.engagement[d]! >= 0) continue;
        const py = lateralOf(w, d), px = depthOf(w, d);
        if (py >= z[0] - q['interact.zoneSlackYd']! && py <= z[1] + q['interact.zoneSlackYd']! && px < bestPx) { best = d; bestPx = px; }
      }
      return best;
    }
    return -1;
  };
  /** Blocker `b` is in front of man `d` (his front half): the only place a blocker gets his hands on a man at arm's reach. */
  const facing = (w: TickWorld, d: number, b: number): boolean => {
    const pl = w.players, h = pl.headingRad[d]!;
    return dCos(h) * (pl.posX[b]! - pl.posX[d]!) + dSin(h) * (pl.posY[b]! - pl.posY[d]!) > 0;
  };
  /**
   * Some blocker of the protection has defender `d` as his man right now, and `d` has not left him across the field.
   * A man who has moved more than `interact.exchangeYd` across from his blocker, to the side of the blocker looking for
   * work, is that blocker's to take (F5.8 exchange: the man blocker passes a rusher who crosses inside to the inside
   * man). Before, an uncovered centre stood by while a shade nose crossed his face toward a play-action quarterback,
   * because the guard who had the nose could not get there: PA deep cross sacks 13% at 0.9 s (part 34).
   */
  const accountedFor = (w: TickWorld, d: number, q: TickResolverParams, helper: number): boolean => {
    if (binding === null) return true;
    const pl = w.players, dy = pl.posY[d]!, toHelper = dy - pl.posY[helper]!;
    for (let b = 0; b < binding.man.length; b++) {
      if (b === helper || binding.man[b] === NOT_IN_PROTECTION || assigned(w, b, q) !== d) continue;
      const fromHis = dy - pl.posY[b]!;
      const crossed = (fromHis < 0 ? -fromHis : fromHis) > q['interact.exchangeYd']! && (toHelper < 0 ? -toHelper : toHelper) < (fromHis < 0 ? -fromHis : fromHis);
      if (!crossed) return true;
    }
    return false;
  };

  /** F4 gap schemes: the play has a puller, so the line blocks down and back, away from the hole. */
  const gapScheme = (w: TickWorld): boolean => { for (let s = 0; s < SLOTS_PER_TEAM; s++) if (w.players.behavior[s] === PULL) return true; return false; };

  const tryOpen = (w: TickWorld, b: number, q: TickResolverParams): void => {
    const pl = w.players, beh = pl.behavior[b]!, pass = PASS_BLOCKERS.has(beh);
    if (!pass && !RUN_BLOCKERS.has(beh)) return;
    if (pl.engagement[b]! >= 0 || pl.hasBall[b] === 1 || isDown(w, b)) return;
    // F4.2 pullers: a pulling lineman leaves the line before he blocks. He does not take a man until he is a pull step
    // down the line (J3.2.2 keyRead.pullStepYd), and he never helps on a block already made: his man is the end man
    // or the linebacker at the hole. Before this, the down lineman over him took him at the snap and power, counter
    // and dart were run with no puller at the hole.
    const pulling = beh === PULL;
    if (pulling) { const dy = pl.posY[b]! - snapY[b]!; if ((dy < 0 ? -dy : dy) < q['keyRead.pullStepYd']!) return; }
    // F12 kickoff return: the blockers are set facing the coverage a few yards off (B6 set-up zone) and get their hands
    // on a cover man running past within arm's reach. Anywhere else, punt returns included, the bodies have to meet.
    const side = w.slots[b]!.side, reach = q['interact.contactGapYd']!, coverReach = w.situation.playKind === 'kickoff' ? q['interact.coverContactGapYd']! : reach;
    // Under a bound protection he takes his own man at once; anyone else only as help on a block already made, or,
    // once he is let go to look for work, late (J6.2.3, J6.2.4).
    const mine = pass && b < SLOTS_PER_TEAM ? assigned(w, b, q) : NOT_IN_PROTECTION;
    const bound = mine !== NOT_IN_PROTECTION, work = bound && mine === -1 && lookingForWork(w);
    // F4 gap schemes (part 39): on a play with a puller the line blocks down, away from the hole, and a man on the hole
    // side of a down blocker is the kick-out's or the wrap's, not his, even when they touch at the snap.
    const holeSide = beh === RUN_BLOCK && b < SLOTS_PER_TEAM && holeAt !== null && holeAt !== 0 && gapScheme(w) ? (holeAt > 0 ? 1 : -1) : 0, sideYd = q['interact.downBlockHoleSideYd']!;
    let best = -1, bestGap = Math.max(reach, pass ? reach : coverReach);
    for (let d = 0; d < SLOT_COUNT; d++) {
      if (w.slots[d]!.side === side || pl.hasBall[d] === 1 || isDown(w, d) || w.tick < freeUntil[d]! || beaten[b * SLOT_COUNT + d] === 1) continue;
      const e = pl.engagement[d]!;
      if (bound && d !== mine && (mine >= 0 || (e < 0 && (!work || accountedFor(w, d, q, b))))) continue;
      // An opponent who is himself blocking someone, or who already has two men on him, is not picked up.
      if (e >= 0 && (pulling || w.contests[e]!.defenseSlot !== d || w.contests[e]!.helperSlots.length > 0)) continue;
      if (holeSide !== 0 && (pl.posY[d]! - pl.posY[b]!) * w.frame.attackDir * holeSide > sideYd) continue;
      const g = gap(w, b, d);
      if (g > bestGap || g > (!pass && COVERING.has(pl.behavior[d]!) && facing(w, d, b) ? coverReach : reach)) continue;
      // Pass protection (J6.2.1): the rusher belongs to the free protector nearest him, so two men do not
      // take one rusher at the snap while the man beside him comes free. Help goes to a blocked rusher only
      // from a protector who has no free rusher of his own near.
      if (pass && (e < 0 ? !ownsRusher(w, b, d) : hasOwnRusher(w, b, q['interact.helpClearYd']!))) continue;
      if (g < bestGap || best < 0) { best = d; bestGap = g; }
    }
    if (best < 0) return;
    const existing = pl.engagement[best]!;
    // J9.4.3 punt protection breakdown: the first time a shield protector meets a given rusher before the kick, he
    // can miss him (wrong man, late step, lunge), and that rusher is past him for the play. Its own keyed draw, once
    // per pair, so no other stream moves. Rate fitted to blocks by rush count (research/tuning/kick-blocks).
    if (puntShield && pass && existing < 0 && beaten[b * SLOT_COUNT + best] === 0 && w.ball.kind === 'held') {
      const ib = w.slots[b]!.playerId, id = w.slots[best]!.playerId, sit = w.situation;
      const u = w.streams('contest', [sit.gameId, sit.playNumber, ib < id ? ib : id, ib < id ? id : ib, 'puntWhiff']).uniform();
      if (u < q[slipped[best] === 1 ? 'interact.puntWhiffPastRate' : 'interact.puntWhiffRate']!) {
        beaten[b * SLOT_COUNT + best] = 1; slipped[best] = 1;
        // Past him as after a shed: he slips by the protector's body and no one can pick him up again at once.
        freeUntil[best] = w.tick + Math.round(q['interact.shedFreeS']! / TICK_S);
        w.emit({ type: 'detail', t: roundSimS((w.tick + 1) * TICK_S), code: 'protection.punt_whiff', playerIds: [ib, id], spot: null, value: null });
        return;
      }
      beaten[b * SLOT_COUNT + best] = 2;
    }
    if (existing >= 0) { w.contests[existing]!.helperSlots.push(b); pl.engagement[b] = existing; return; }
    // F7.1 play action: the line shows run (low hats, see key-evidence) but it is a pass play, and a lineman may not
    // drive his man downfield while the ball is behind the line (B5 ineligible downfield). So a block a lineman on
    // run blocks takes while the passer still holds the ball on a pass play is pass protection: no run leverage, no displacement,
    // the pass-rush contest. Before this a defender who won a fake run block ran free at the quarterback (PA sacks 31%).
    const qb = passer === null ? -1 : passer();
    const protecting = !pass && b < SLOTS_PER_TEAM && pl.eligible[b] !== 1 && qb >= 0 && pl.hasBall[qb] === 1 && depthOf(w, qb) <= 0;
    const type: ContestType = pass || protecting ? 'passBlock' : 'runBlock';
    const idB = w.slots[b]!.playerId, idD = w.slots[best]!.playerId, sit = w.situation;
    const first = everEngaged[best] === 0;
    everEngaged[best] = 1;
    // J6.2.4: a rusher the protection did not expect (not a line threat, the Mike or on a scan list when it was set)
    // is picked up late, whether he lands in a slider's gap or on a man looking for work.
    const late = bound && RUSHERS.has(pl.behavior[best]!) && !binding!.expected.includes(best);
    const index = w.contests.length;
    w.contests.push({
      type, offenseSlot: b, defenseSlot: best, advantage: late ? contests!.passRush.startAdvantage('lateRecognition') : (first && startAdvantage !== null ? startAdvantage(b, best) : 0) + (first && type === 'runBlock' ? movementA(best) : 0), startedTick: w.tick, helperSlots: [],
      stream: w.streams('contest', [sit.gameId, sit.playNumber, idB < idD ? idB : idD, idB < idD ? idD : idB, type]),
    });
    const py = (pl.posY[best]! - w.frame.originY) * w.frame.attackDir;
    open[index] = true; interior[index] = (py < 0 ? -py : py) <= q['interact.interiorHalfWidthYd']!; held[index] = 0; countered[index] = false;
    pl.engagement[b] = index; pl.engagement[best] = index;
    if (late) w.emit({ type: 'detail', t: roundSimS((w.tick + 1) * TICK_S), code: 'protection.late_pickup', playerIds: [idB, idD], spot: null, value: null });
  };

  /** J6.2.4: a rusher no blocker ever touched who reaches the passer's pressure distance is an unblocked pressure. Noted once each. */
  const noteFree = (w: TickWorld, q: TickResolverParams): void => {
    const c = w.ball.kind === 'held' ? w.ball.carrierSlot : -1;
    if (c < 0 || passer === null || c !== passer() || depthOf(w, c) > 0) return;
    const pl = w.players, reach = q['interact.freePressureYd']!;
    for (let d = SLOTS_PER_TEAM; d < SLOT_COUNT; d++) {
      if (everEngaged[d] === 1 || freeNoted[d] === 1 || isDown(w, d) || !RUSHERS.has(pl.behavior[d]!)) continue;
      const dx = pl.posX[d]! - pl.posX[c]!, dy = pl.posY[d]! - pl.posY[c]!;
      if (dSqrt(dx * dx + dy * dy) > reach) continue;
      freeNoted[d] = 1;
      w.emit({ type: 'detail', t: roundSimS((w.tick + 1) * TICK_S), code: 'protection.unblocked_pressure', playerIds: [w.slots[d]!.playerId], spot: null, value: null });
    }
  };

  /**
   * J6.3.4 rules 2 and 3: a down lineman moving with the play's flow meets his blocker late and outside the aiming point
   * (start A -0.4); one moving against it runs himself out of his gap (+0.3 for the blocker). The flow is the side of
   * the designed hole; a hole straight at the ball has none.
   */
  const movementA = (d: number): number => {
    if (lineMove === 0 || holeAt === null || holeAt === 0 || d < SLOTS_PER_TEAM) return 0;
    if (snapDepth[d]! > contests!.runBlock.movementLineDepthYd()) return 0;
    return contests!.runBlock.movementStart(lineMove * holeAt > 0 ? 'withFlow' : 'againstFlow');
  };

  const stage: PlayStage = {
    name: 'interact',
    begin(w: TickWorld): void {
      p = tickResolverParams(w.params);
      open.length = 0; interior.length = 0; held.length = 0; countered.length = 0;
      freeUntil.fill(-2147483648); everEngaged.fill(0); freeNoted.fill(0); beaten.fill(0); slipped.fill(0); pastTick.fill(-1);
    },
    run(w: TickWorld): void {
      if (w.tick < 0 || w.deadAtTick !== null || contests === null) return;
      const q = p ?? (p = tickResolverParams(w.params));
      if (w.tick === 0) {
        for (let s = 0; s < SLOT_COUNT; s++) { snapY[s] = w.players.posY[s]!; snapDepth[s] = depthOf(w, s); }
        // J6.3.4: its own keyed draws, taken on every designed run, so no other stream moves.
        lineMove = 0;
        if (holeAt !== null) {
          const st = w.streams('contest', [w.situation.gameId, w.situation.playNumber, 'lineMovement']);
          const u1 = st.uniform(), u2 = st.uniform();
          if (u1 < contests.runBlock.movementShare()) lineMove = u2 < 0.5 ? -1 : 1;
        }
      }
      const n = w.contests.length;
      for (let i = 0; i < n; i++) if (open[i]) step(w, i, q);
      for (let b = 0; b < SLOT_COUNT; b++) tryOpen(w, b, q);
      if (binding !== null) noteFree(w, q);
    },
  };

  const limit: EngagementLimit = (w, slot, out) => {
    const i = w.players.engagement[slot]!;
    if (i < 0 || contests === null || !open[i]) return false;
    const c = w.contests[i]!;
    if (c.defenseSlot !== slot) return false;
    const g = c.type === 'passBlock' ? contests.passRush.rushSpeedFactor(c.advantage) : contests.runBlock.defenderSpeedFactor(c.advantage);
    out[0] = w.slots[slot]!.movement.vMaxYps * g; out[1] = 0; out[2] = 0;
    return true;
  };

  return {
    stage, limit,
    slipping: (w, slot) => w.tick >= 0 && w.tick < freeUntil[slot]!,
    setPlay(c, start, punt = false, hole) { contests = c; startAdvantage = start; binding = null; passer = null; duoOf = null; zoneOf = null; puntShield = punt; holeAt = hole ?? null; },
    setProtection(b, who) { binding = b; passer = who; },
    setDuo(f) { duoOf = f; },
    setZone(f) { zoneOf = f; },
    blockTarget: (w, slot) => { const t = assigned(w, slot, p ?? (p = tickResolverParams(w.params))); return t === NOT_IN_PROTECTION ? -1 : t; },
    isOpen: (index) => open[index] === true,
  };
}
