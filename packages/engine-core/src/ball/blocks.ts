// J9.4.3 kick block contest at the strike, and the blocked kick's rebound. Called by the kick operation
// (tick-resolver/kick-op.ts) when the foot meets the ball on a punt, field goal or try.
import { SLOTS_PER_TEAM, SLOT_COUNT, TICK_S, issToZ, roundSimS, roundYd, type TickWorld } from '@gm/schema';
import { dSqrt } from '../dmath.ts';
import { kickHeightAtYd, rusherBlockChance } from './kicks.ts';
import { ballParams } from './params.ts';

export interface Launch3 { readonly startH: number; readonly vx: number; readonly vy: number; readonly vh: number }

/**
 * J9.4.3 block contest at the strike. Returns the blocking slot, or -1. Draws only from the `kickBlock` contest stream
 * (rusher with the best chance, nearest protector), and only when some rusher has a chance.
 */
export function kickBlockContest(w: TickWorld, kickerSlot: number, l: Launch3, punt: boolean): number {
  const p = ballParams(w.params), pl = w.players;
  const vxy = dSqrt(l.vx * l.vx + l.vy * l.vy);
  if (!(vxy > 0)) return -1;
  const ux = l.vx / vxy, uy = l.vy / vxy, bx = w.ball.x, by = w.ball.y;
  const b0 = punt ? p['block.b0Punt']! : p['block.b0']!;
  const maxAlong = p['block.maxAlongYd']!, half = p['block.handHalfWidthYd']!;
  const kickSide = kickerSlot < SLOTS_PER_TEAM ? 0 : 1;
  const from = kickSide === 0 ? SLOTS_PER_TEAM : 0, to = from + SLOTS_PER_TEAM;
  let none = 1, best = -1, bestP = 0;
  const chance = new Float64Array(SLOT_COUNT);
  for (let s = from; s < to && s < SLOT_COUNT; s++) {
    let dx = pl.posX[s]! - bx, dy = pl.posY[s]! - by;
    let a = dx * ux + dy * uy;
    if (a < 0.3 || a > maxAlong) continue;
    // Where he is when the ball gets to him: his own velocity over the ball's time to reach him.
    const tArr = a / vxy;
    dx += pl.velX[s]! * tArr; dy += pl.velY[s]! * tArr;
    a = dx * ux + dy * uy;
    if (a < 0.3) a = 0.3;
    const lat = dx * uy - dy * ux, miss = (lat < 0 ? -lat : lat) - half;
    const info = w.slots[s]!.player;
    const engaged = pl.engagement[s]! >= 0;
    const reach = info.heightIn * p['block.reachPerHeight']! / 36 + p['block.leapYd']!
      + p['block.leapPerZYd']! * issToZ(info.attributes['kick_blocking'] ?? 50) - (engaged ? p['block.engagedReachYd']! : 0);
    const clear = kickHeightAtYd(l.startH, vxy, l.vh, a) - reach;
    const c = rusherBlockChance(clear, miss, b0, p);
    if (!(c > 1e-6)) continue;
    chance[s] = c; none *= 1 - c;
    if (c > bestP) { bestP = c; best = s; }
  }
  if (best < 0) return -1;
  // Nearest protector to the best rusher names the other side of the contest.
  let prot = kickerSlot, nd = Infinity;
  for (let s = kickSide === 0 ? 0 : SLOTS_PER_TEAM, e = s + SLOTS_PER_TEAM; s < e; s++) {
    if (s === kickerSlot) continue;
    const dx = pl.posX[s]! - pl.posX[best]!, dy = pl.posY[s]! - pl.posY[best]!, d = dx * dx + dy * dy;
    if (d < nd) { nd = d; prot = s; }
  }
  const ia = w.slots[best]!.playerId, ib = w.slots[prot]!.playerId, sit = w.situation;
  const st = w.streams('contest', [sit.gameId, sit.playNumber, ia < ib ? ia : ib, ia < ib ? ib : ia, 'kickBlock']);
  const uBlock = st.uniform(), uWho = st.uniform();
  if (uBlock >= 1 - none) return -1;
  // Who got the hand on it: in proportion to each man's chance.
  let total = 0;
  for (let s = 0; s < SLOT_COUNT; s++) total += chance[s]!;
  let acc = 0, who = best;
  for (let s = 0; s < SLOT_COUNT; s++) {
    if (chance[s]! <= 0) continue;
    acc += chance[s]!;
    if (uWho * total < acc) { who = s; break; }
  }
  w.emit({
    type: 'contest', t: roundSimS(w.tick * TICK_S), contest: 'kickBlock', winnerId: w.slots[who]!.playerId, loserId: ib,
    spot: { x: roundYd(pl.posX[who]!), y: roundYd(pl.posY[who]!) },
  });
  return who;
}

/** The blocked kick's rebound off the hands (J9.4.3): mostly back and to the side, low. Draws continue the contest stream. */
export function blockRebound(w: TickWorld, who: number, l: Launch3): { x: number; y: number; h: number; vx: number; vy: number; vh: number } {
  const p = ballParams(w.params), pl = w.players, sit = w.situation;
  const st = w.streams('contest', [sit.gameId, sit.playNumber, w.slots[who]!.playerId, w.slots[who]!.playerId, 'kickBlockRebound']);
  const vxy = dSqrt(l.vx * l.vx + l.vy * l.vy), ux = l.vx / vxy, uy = l.vy / vxy;
  const lo = p['block.reboundAlongMin']!, hi = p['block.reboundAlongMax']!;
  const along = (lo + (hi - lo) * st.uniform()) * vxy, side = (2 * st.uniform() - 1) * p['block.reboundLat']! * vxy;
  const up = p['block.reboundUpYps']! * st.uniform();
  const bx = pl.posX[who]!, by = pl.posY[who]!;
  return { x: bx, y: by, h: 2.5, vx: along * ux - side * uy, vy: along * uy + side * ux, vh: up };
}
