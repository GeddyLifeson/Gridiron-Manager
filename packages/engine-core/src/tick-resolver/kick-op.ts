// The kick-play operation as a tick stage (J9.4.1, J9.4.2, J9.5.1, J9.6.1, J9.6.2). ball/kicks.ts is
// the math; this file decides when the foot meets the ball and hands the flight to the ball stage.
//
//   Place kick (field goal, try): the snap reaches the holder at tick 0. The operation is drawn then
//     (snap-to-foot time and quality), and the kick leaves the hold spot when that time has run, if
//     the holder still has the ball. A bobble yields no kick: the holder is then a runner. A kick that
//     reaches the plane of the goal ends the play there, good or not; one that comes down short of it
//     is a live ball in the field of play.
//   Punt: the punter kicks when the snap-to-foot time has run, if he still has the ball.
//   Free kick (kickoff, safety kick, onside kick, fair-catch kick): there is no snap; the ball is
//     kicked at tick 0 from the spot.
//
//   A play from a kicking look (F12.7.1, `PlaySetup.kickLook`): an offensive call snapped from a punt or
//     place-kick formation, a fake. Nobody kicks and this operation owns nobody. Its one job is the long
//     snap: the pre-snap stage put the ball in the air toward the man the play names (J9.1.2), and here
//     he takes it when it arrives, or it goes by him on a snap drawn loose. From then on he is a passer
//     (the quarterback module, if the play gave him a procedure) or a runner (the carrier module).
//
// Draws: stream `ball` of the kick's own flight index, operation first, then the kick (J13.2.1). A
// play from a kicking look draws nothing here.
//
// Blocks (J9.4.3): when the foot meets the ball on a punt, field goal or try, every opponent within reach of the
// kick's path races it. Each one's position is carried forward to the moment the ball passes him (his own speed);
// the ball's height there against his reach (height, leap from kick_blocking, less when a protector still has him)
// and how far outside his hands it passes give his chance (ball/kicks.ts `rusherBlockChance`). One event contest on
// `contest` (closest-to-blocking rusher, nearest protector, `kickBlock`) decides block or not, and who. A blocked kick
// is a loose ball at his hands with a drawn rebound; the kick event names him. The race itself is the tick engine's:
// a slow operation or a protector beaten off the edge puts a rusher deeper, under a lower ball.
//
// Not built, and said so in the handoff: the kicker's approach as
// movement (the foot is taken to be at the ball on time), a hurried "mayday" unit, the called landing
// point of a kickoff (a parameter stands in for the call), the punt type beyond distance against
// directional, and the I4.6.1 trigger read (the protector or holder checking the look and choosing
// between the fake and the kick: a called fake is always run).
import {
  SLOTS_PER_TEAM, SLOT_COUNT, TICK_S, issToZ, roundSimS, roundYd,
  type Assignment, type KickKind, type PlayInput, type TickWorld,
} from '@gm/schema';
import { blockRebound, kickBlockContest } from '../ball/blocks.ts';
import { dSqrt } from '../dmath.ts';
import {
  ballParams, beginKickFlight, beginLoose, kickoffLaunch, launchKick, puntLaunch, puntOperationTimeS, resolveKickoff, resolveOnside, resolveOperation,
  resolvePlaceKick, resolvePunt, type KickLaunch, type Operation, type PlaceKick,
} from '../ball/index.ts';
import type { Perception } from '../perception/index.ts';
import type { SnapResult } from '../presnap/index.ts';
import type { PlayStage } from '../tick/loop.ts';
import { declareDead } from './finish.ts';
import { tickResolverParams } from './params.ts';
import type { KickLook } from './ports.ts';

export const FREE_KICKS: readonly KickKind[] = ['kickoff', 'onside_kick', 'safety_kick', 'fair_catch_kick'];
export function isFreeKick(input: PlayInput): boolean {
  const c = input.calls.snapping;
  return c.unit === 'kick' && FREE_KICKS.includes(c.kickKind);
}

export interface KickOp {
  readonly stage: PlayStage;
  /** Call before the loop's `begin`. `assignments` are the kicking team's, team-slot order; `pressure` is D4's pressure of the moment. */
  setPlay(input: PlayInput, assignments: readonly Assignment[], pressure: number, snap: () => SnapResult | null, look?: KickLook | null, kickAs?: KickKind | null): void;
  /** The slot this operation still owns (punter before the punt, holder before the place kick), or -1. */
  owner(): number;
}

const CLEAN: Operation = { timeS: 0, quality: 'clean', errorMult: 1 };

export function createKickOp(perception: Perception): KickOp {
  let kind: KickKind | null = null, aim: 'left' | 'middle' | 'right' | null = null;
  let kicker = -1, holder = -1, snapper = -1, pressure = 0;
  let snapOf: () => SnapResult | null = () => null;
  let started = false, kicked = false, op: Operation | null = null, opTimeS = 0;
  let result: { t: number; x: number; y: number; pk: PlaceKick } | null = null;
  let look: KickLook | null = null, lookNoted = false, snapDone = false;

  const z = (w: TickWorld, slot: number, attr: string): number => issToZ(slot >= 0 ? (w.slots[slot]!.player.attributes[attr] ?? 50) : 50);
  const aimLat = (w: TickWorld): number => {
    const a = tickResolverParams(w.params)['kick.aimLatYd']!;
    return aim === 'left' ? a : aim === 'right' ? -a : 0;
  };
  /** Tells the 22 players a kick is in the air (J3.5.1), from the landing the launch predicted. */
  const announce = (w: TickWorld): void => {
    const e = w.events[w.events.length - 1]!;
    if (e.type === 'kick') perception.notifyBallInAir(w, kicker, e.landingSpot.x, e.landingSpot.y, Math.round(e.hangTimeS / TICK_S));
  };
  const launch = (w: TickWorld, k: KickKind, l: KickLaunch, kPerYd: number, spiral: boolean, bias: number, highHop: boolean, crossed: boolean): boolean => {
    // J9.4.3: a scrimmage kick races the rush at the foot. Free kicks have no rush.
    const who = k === 'punt' || k === 'field_goal' || k === 'try_kick' ? kickBlockContest(w, kicker, l, k === 'punt') : -1;
    if (who >= 0) {
      const at = blockRebound(w, who, l);
      launchKick(w, { kickKind: k, kickerSlot: kicker, launch: { x: w.ball.x, y: w.ball.y, h: l.startH, vx: l.vx, vy: l.vy, vh: l.vh }, kPerYd, spiral, bias, highHop, crossedLine: false, blockedBySlot: who });
      beginLoose(w, -1, at, ballParams(w.params));
      kicked = true;
      return false;
    }
    launchKick(w, { kickKind: k, kickerSlot: kicker, launch: { x: w.ball.x, y: w.ball.y, h: l.startH, vx: l.vx, vy: l.vy, vh: l.vh }, kPerYd, spiral, bias, highHop, crossedLine: crossed });
    kicked = true;
    announce(w);
    return true;
  };
  const placeKick = (w: TickWorld, k: KickKind, o: Operation): void => {
    const p = ballParams(w.params), rng = beginOrCurrent(w);
    const t0 = w.tick * TICK_S;
    const pk = resolvePlaceKick(rng, {
      geometry: w.geometry, environment: w.environment, holdX: w.ball.x, holdY: w.ball.y, attackDir: w.snappingAttackDir,
      zLeg: z(w, kicker, 'leg_strength_place_kick'), zAccuracy: z(w, kicker, 'accuracy_place_kick'), zComposure: z(w, kicker, 'composure'), pressure,
    }, o, p);
    const flew = launch(w, k, { ...pk.launch, startH: 0 }, p['fg.dragPerYd']!, false, 0, false, true);
    if (flew && pk.atPlane !== null) result = { t: t0 + pk.atPlane.t, x: pk.atPlane.x, y: pk.atPlane.y, pk };
  };
  // The operation draws opened the kick's flight at tick 0; the kick's own draws continue the same stream.
  let stream: ReturnType<typeof beginKickFlight> | null = null;
  const beginOrCurrent = (w: TickWorld) => stream ?? (stream = beginKickFlight(w));

  const start = (w: TickWorld): void => {
    started = true;
    const p = ballParams(w.params), q = tickResolverParams(w.params), dir = w.snappingAttackDir;
    if (kind === 'kickoff' || kind === 'safety_kick') {
      const d = resolveKickoff(beginKickFlight(w), {
        zLeg: z(w, kicker, 'leg_strength_place_kick'), zPlacement: z(w, kicker, 'kickoff_placement'), type: 'deep',
        targetAlongYd: q['kick.kickoffTargetAlongYd']!, targetLatYd: aimLat(w),
      }, p);
      launch(w, kind, kickoffLaunch(w.ball.x, w.ball.y, dir, d, p), p['punt.dragPerYd']!, false, 0, false, true);
    } else if (kind === 'onside_kick') {
      const d = resolveOnside(beginKickFlight(w), w.ball.x, w.ball.y, dir, z(w, kicker, 'onside_and_specialty_kicks'), aimLat(w), p);
      launch(w, kind, d.launch, p['punt.dragPerYd']!, false, 0, d.highHop, true);
      w.emit({ type: 'detail', t: roundSimS(w.tick * TICK_S), code: `kickOp.onside.${d.quality}`, playerIds: [w.slots[kicker]!.playerId], spot: null, value: null });
    } else if (kind === 'fair_catch_kick') {
      placeKick(w, kind, CLEAN);
    } else {
      // A snapped kick. A loose snap leaves nothing to operate on: the ball is live on the ground.
      const snap = snapOf();
      if (snap === null || snap.quality === 'loose') { kicked = true; return; }
      if (kind === 'punt') {
        opTimeS = puntOperationTimeS(z(w, snapper, 'long_snap'), z(w, kicker, 'punt_get_off_time'), p) + snap.extraS;
      } else {
        stream = beginKickFlight(w);
        op = resolveOperation(stream, { zSnap: z(w, snapper, 'long_snap'), zHold: z(w, holder, 'holding'), environment: w.environment, hurried: false }, p);
        opTimeS = op.timeS + snap.extraS;
        if (op.quality !== 'clean') w.emit({ type: 'detail', t: 0, code: `kickOp.${op.quality}`, playerIds: holder >= 0 ? [w.slots[holder]!.playerId] : [], spot: null, value: op.errorMult });
        if (op.quality === 'bobble') kicked = true;
      }
    }
  };

  const strike = (w: TickWorld): void => {
    const has = kind === 'punt' ? kicker : holder;
    // The man who should have the ball lost it (a tackle is the carrier module's, a fumble too): no kick.
    if (w.ball.kind !== 'held' || w.ball.carrierSlot !== has) { kicked = true; return; }
    if (kind !== 'punt') { placeKick(w, kind!, op!); return; }
    const p = ballParams(w.params), q = tickResolverParams(w.params), pl = w.players, dir = w.snappingAttackDir;
    // J9.5.1 pressure: how close the nearest free opponent is when the ball is struck.
    let near = Infinity;
    for (let s = SLOTS_PER_TEAM; s < SLOT_COUNT; s++) {
      if (pl.engagement[s]! >= 0) continue;
      const dx = pl.posX[s]! - pl.posX[kicker]!, dy = pl.posY[s]! - pl.posY[kicker]!, d = dSqrt(dx * dx + dy * dy);
      if (d < near) near = d;
    }
    const range = q['kick.pressureRangeYd']!, press = near >= range ? 0 : 1 - near / range;
    const d = resolvePunt(beginKickFlight(w), {
      zLeg: z(w, kicker, 'leg_strength_punt'), zHang: z(w, kicker, 'hang_time'), zDirectional: z(w, kicker, 'directional_punting'),
      type: aim === 'left' || aim === 'right' ? 'directional' : 'distance', pressure: press,
      toGoalYd: dir === 1 ? w.geometry.goalLineEastX - w.frame.originX : w.frame.originX - w.geometry.goalLineWestX,
    }, p);
    // J9.5.1 draws the gross distance, which is counted from the line of scrimmage: the ball also has to cover the
    // punter's depth behind the line. Launching the drawn distance from his foot made every punt his depth short.
    const behindLine = -(w.ball.x - w.frame.originX) * dir;
    const fromFoot = { ...d, distYd: d.distYd + (behindLine > 0 ? behindLine : 0) };
    const flew = launch(w, 'punt', puntLaunch(w.ball.x, w.ball.y, dir, fromFoot, aimLat(w), p), p['punt.dragPerYd']!, d.spiral, d.bias, false, d.distYd > 0);
    if (flew && d.shank) w.emit({ type: 'detail', t: roundSimS(w.tick * TICK_S), code: 'kickOp.shank', playerIds: [w.slots[kicker]!.playerId], spot: null, value: null });
  };

  /** A play from a kicking look: say so once, then complete the long snap when the ball has reached the man it was snapped to. */
  const longSnap = (w: TickWorld): void => {
    if (!lookNoted) {
      lookNoted = true;
      w.emit({ type: 'detail', t: 0, code: `kickOp.look.${look!.kind}`, playerIds: [], spot: null, value: null });
    }
    if (snapDone) return;
    const snap = snapOf();
    // No snap, or one that was in his hands at tick 0: nothing to complete.
    if (snap === null || !(snap.arriveS > 0)) { snapDone = true; return; }
    const b = w.ball;
    // Something else happened to the ball on its way: it is no longer the snap.
    if (b.kind !== 'snapInFlight') { snapDone = true; return; }
    if ((w.tick + 1) * TICK_S + 1e-9 < snap.arriveS) return;
    snapDone = true;
    const r = snap.receiverSlot, info = w.slots[r]!, pl = w.players, t = roundSimS(snap.arriveS);
    if (snap.quality === 'loose') {
      // J5.6.2 drew it loose: it goes by him with the pace it has, live on the ground behind the formation.
      w.emit({
        type: 'fumble', t, marginYd: null, marginS: null, visibility: 'crowded', kind: 'bad_snap', playerId: info.playerId, side: info.side, forcedById: null,
        spot: { x: roundYd(b.x), y: roundYd(b.y) },
      });
      beginLoose(w, -1, { x: b.x, y: b.y, h: b.heightYd, vx: b.velX, vy: b.velY, vh: b.velHeight }, ballParams(w.params));
      return;
    }
    b.kind = 'held'; b.carrierSlot = r; b.lastPossessorSlot = r; b.heightYd = 0; b.velHeight = 0; b.passForward = null; b.kickKind = null;
    b.x = pl.posX[r]!; b.y = pl.posY[r]!; b.velX = 0; b.velY = 0;
    pl.hasBall[r] = 1;
    w.emit({ type: 'possession', t, side: info.side, playerId: info.playerId, spot: { x: roundYd(b.x), y: roundYd(b.y) }, how: 'snap' });
  };

  const stage: PlayStage = {
    name: 'interact',
    begin(): void { started = false; kicked = false; op = null; opTimeS = 0; result = null; stream = null; lookNoted = false; snapDone = false; },
    run(w: TickWorld): void {
      if (look !== null) { if (w.tick >= 0 && w.deadAtTick === null) longSnap(w); return; }
      if (kind === null || w.tick < 0 || w.deadAtTick !== null) return;
      if (!started) start(w);
      if (!kicked && w.tick * TICK_S + 1e-9 >= opTimeS) strike(w);
      if (result !== null) {
        // Something touched the kick on its way (a block, once that contest exists): the flight is no longer the drawn one.
        if (w.ball.kind !== 'kickInFlight') { result = null; return; }
        if ((w.tick + 1) * TICK_S + 1e-9 >= result.t) {
          const good = result.pk.result === 'good';
          declareDead(w, good ? 'kick_through_uprights' : result.pk.hit !== 'none' ? 'kick_hit_goal' : 'kick_failed', result.t, roundYd(result.x), roundYd(result.y), -1);
        }
      }
    },
  };

  return {
    stage,
    owner(): number {
      if (kind === null || kicked || FREE_KICKS.includes(kind)) return -1;
      return kind === 'punt' ? kicker : holder;
    },
    setPlay(input, assignments, pressureOfMoment, snap, kickLook = null, kickAs = null) {
      const c = input.calls.snapping;
      look = kickLook;
      // A checked fake that became the kick (I4.6.1) is still an offensive call: the kick is the look's, aimed straight.
      kind = c.unit === 'kick' ? c.kickKind : kickAs;
      aim = c.unit === 'kick' ? c.direction : null;
      const find = (type: string): number => assignments.findIndex((a) => a.behavior.type === type);
      kicker = find('kicker'); holder = find('holder'); snapper = find('snapper');
      if (kicker < 0) kicker = 0;
      pressure = pressureOfMoment; snapOf = snap;
    },
  };
}
