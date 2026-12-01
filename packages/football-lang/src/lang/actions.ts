// Implementations of the actions vocabulary (J4.1.3). One factory per name in vocabulary.json:
// "each maps to exactly one implementation in the engine". An action turns the matched rule into a
// movement intent for J2 (target, facing, effort, move mode), a technique choice for J6, and calls
// (J3.6). It reads the perceived view only. A fired action persists tick after tick until another
// rule fires or it reports that it is complete (J4.4.1 rule 3).
import { SLOTS_PER_TEAM, TICK_S, type PerceivedEntity } from '@gm/schema';
import { aim, dist, eachOf, face, faceBall, nearestOf, seenCarrier, speed, type ActivePoint, type Ctx, type Sel } from './runtime.ts';
import type { Args, CompileEnv } from './conditions.ts';
const NO_MEET = -1e9;
import { isBehavior } from './vocabulary.ts';

/** Runs one tick of the action. `first` is true on the tick the rule fired. Returns true when the action is complete. */
export type ActFn = (c: Ctx, first: boolean) => boolean;

const str = (a: Args, k: string): string => String(a[k]);
const num = (a: Args, k: string): number => Number(a[k]);
const sgn = (v: number): 1 | -1 => (v >= 0 ? 1 : -1);

/** Selectors for a slot found at run time (peel to back). Built once, so setting a man allocates nothing. */
const SLOT_SELS: readonly Sel[] = Array.from({ length: 2 * SLOTS_PER_TEAM }, (_, s): Sel => (c) => (s === c.slot ? c.self : c.view.entity(s)));

/** J6.3.2 climb: go up to the nearest second-level defender, meeting him where he is going. */
function climbTo(c: Ctx): void {
  const e = nearestOf(c, c.oppStart, (x) => x.px >= c.k.climbMinDepth);
  c.intent.arrival = 'through'; c.intent.moveMode = 'sprint';
  if (e === null) { aim(c, c.self.px + c.k.extend, c.self.py); return; }
  // A linebacker filling downhill and a climber running up pass each other inside a tick if the climber aims at
  // his current spot.
  const d = dist(e.px, e.py, c.self.px, c.self.py), t = Math.min(d / c.k.climbClosingYps, c.k.pursueMaxLeadS);
  aim(c, e.px + e.velPx * t, e.py + e.velPy * t); face(c, e.px, e.py);
  // He breaks down as he gets to him, to fit up on him rather than run past.
  if (d <= c.k.climbBreakdownYd) c.intent.arrival = 'breakdown';
}

function hold(c: Ctx): void { aim(c, c.self.px, c.self.py); c.intent.arrival = 'arrive'; }

/** Path following by waypoint kind (J2.5.1). Returns true once a `settle` point is reached. */
function followPath(c: Ctx): boolean {
  const path = c.path, n = path.length, k = c.k;
  if (n === 0) {
    c.stemDone = true; c.atTarget = true;
    // A man with the ball and no drawn path runs for the goal line he attacks; the carrier's reads belong to K1.
    if (c.behavior === 'ballCarrier') { aim(c, c.self.px + (c.offense ? 1 : -1) * k.extend, c.self.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; return false; }
    hold(c);
    return true;
  }
  // F4 the draw: the back sets as a pass protector at his first point and holds there until his delay is up, then
  // runs the rest of his track to take the ball late. Before this the draw back ran straight to the mesh and the
  // ball was handed off 0.4 s after the snap, before any defender had read pass.
  const delayS = c.a.behavior.params['delayS'];
  if (c.behavior === 'ballCarrier' && typeof delayS === 'number' && c.view.tSinceSnapS < delayS && c.view.believedCarrierSlot() !== c.slot) {
    c.pathIndex = 0; aim(c, path[0]!.px, path[0]!.py); c.intent.arrival = 'arrive'; c.intent.moveMode = 'shuffle';
    return false;
  }
  while (c.pathIndex < n) {
    const w = path[c.pathIndex]!;
    const d = dist(w.px, w.py, c.self.px, c.self.py);
    if (w.kind === 'settle') { if (d <= k.arriveRadius) { c.atTarget = true; c.stemDone = true; } break; }
    if (d > k.passRadius) {
      // A point he has run past counts as reached. A crosser carried a yard wide of a point by traffic used to circle
      // back to touch it, and stood in the middle of the field while the ball went where his route was drawn.
      const fromX = c.pathIndex > 0 ? path[c.pathIndex - 1]!.px : c.startPx, fromY = c.pathIndex > 0 ? path[c.pathIndex - 1]!.py : c.startPy;
      if ((c.self.px - w.px) * (w.px - fromX) + (c.self.py - w.py) * (w.py - fromY) <= 0) break;
    }
    if (w.kind === 'cut') c.stemDone = true;
    c.pathIndex++;
  }
  c.intent.moveMode = 'sprint';
  // F4 the mesh: the back runs his track to the quarterback under control (lang.mesh.approachEffort), and opens up once
  // he has the ball. Flat out he took the handoff 0.4 s early and 1.6 yd shallow against real tracking.
  // A faking back (play action, boot) shows the same tempo to the mesh, his first drawn point, and then carries out
  // the fake flat out (F7). Kept at the approach effort for his whole track, play action lost 0.8 yd a pass (part 33).
  const fakeCarriedOut = c.a.behavior.params['fake'] === true && c.pathIndex > 0;
  if (c.behavior === 'ballCarrier' && c.view.believedCarrierSlot() !== c.slot && !fakeCarriedOut) c.intent.effort = k.meshApproachEffort;
  if (c.pathIndex < n) {
    const w = path[c.pathIndex]!;
    aim(c, w.px, w.py);
    c.intent.arrival = w.kind === 'settle' ? 'arrive' : 'through';

    return w.kind === 'settle' && c.atTarget;
  }
  // Past the last point: keep running along the last leg.
  c.stemDone = true; c.atTarget = true;
  const last = path[n - 1]!;
  const fromX = n > 1 ? path[n - 2]!.px : c.startPx, fromY = n > 1 ? path[n - 2]!.py : c.startPy;
  const len = dist(last.px, last.py, fromX, fromY);
  if (len === 0) { aim(c, last.px, last.py); c.intent.arrival = 'arrive'; return true; }
  let tx = last.px + ((last.px - fromX) / len) * k.extend, ty = last.py + ((last.py - fromY) / len) * k.extend;
  // He does not run out of bounds: short of the sideline he turns up the field along it.
  const sl = c.view.sidelines?.();
  if (sl !== undefined) {
    const lo = sl.lo + k.sidelineRoom, hi = sl.hi - k.sidelineRoom;
    const t = ty > hi ? (hi - c.self.py) / (ty - c.self.py) : ty < lo ? (lo - c.self.py) / (ty - c.self.py) : 1;
    if (t < 1) {
      if (t > 0 && dist(c.self.px + (tx - c.self.px) * t, c.self.py + (ty - c.self.py) * t, c.self.px, c.self.py) > k.passRadius) { tx = c.self.px + (tx - c.self.px) * t; ty = ty > hi ? hi : lo; }
      else { tx = c.self.px + (c.offense ? 1 : -1) * k.extend; ty = ty > hi ? hi : lo; }
    }
  }
  aim(c, tx, ty);
  c.intent.arrival = 'through';
  return false;
}

/**
 * F12 hold-up on a return: the blocker does not chase a cover man in the open field (the man runs past him); he
 * gets onto the man's line to the ball carrier, `holdUpLeadYd` in front of him, sets there and lets him come.
 * Inside engage range, or with no carrier in sight, he goes at the man himself.
 */
function holdUp(c: Ctx, e: PerceivedEntity | null): boolean {
  if (e === null) { hold(c); return false; }
  const k = c.k, toMe = dist(e.px, e.py, c.self.px, c.self.py), r = carrierOrBall(c);
  face(c, e.px, e.py); c.intent.arrival = 'through';
  if (r === null || toMe <= 2 * k.engageRange) { aim(c, e.px, e.py); return false; }
  const dx = r.px - e.px, dy = r.py - e.py, len = Math.sqrt(dx * dx + dy * dy);
  if (len < 1e-6) { aim(c, e.px, e.py); return false; }
  const lead = Math.min(0.5 * len, k.holdUpLead);
  aim(c, e.px + (dx / len) * lead, e.py + (dy / len) * lead); c.intent.arrival = 'arrive'; c.intent.moveMode = 'sprint';
  return false;
}

/**
 * F8.6.2 force: outside the tackles one defender keeps outside leverage on the ball and turns it in. A defender aligned
 * outside the box on the side the runner has taken (the runner himself outside the box there, still behind the line)
 * comes up to the line outside him instead of waiting at his own spot for the runner to reach the line: before this a
 * corner waited 9 yd from a toss back as he turned up, and corners made 5 of 133 toss tackles (perimeter runs part 2).
 * Gated on the runner's side and width (outside the box, or already moving that way faster than force.lateralYps, as a
 * pitch does), so an inside run leaves wide defenders where they were (part 53). The ball stands in for the runner
 * while a pitch is in the air.
 */
function force(c: Ctx, e: PerceivedEntity): boolean {
  const k = c.k, s = sgn(c.startPy);
  // The end man on the line walked up outside a tight end (the front's tight-end adjustment, `edge`) is the force
  // player to his side though he stands inside the box: nobody else is on the line outside the down block.
  // He keeps outside leverage from the snap (never steps inside his own spot) and attacks at the runner's depth, no
  // deeper than 3 yd (design value): read on the run like any filler, he first stepped inside toward the mesh and then
  // turned back out, and reached the toss 5 yd inside the back at the line (perimeter runs part 10).
  const edge = c.a.behavior.params['edge'] === true;
  if (edge) { if (e.px >= 0 || s * e.py <= 0) return false; }
  else if (Math.abs(c.startPy) <= k.boxHalfWidth || e.px >= 0 || s * e.py <= 0 || (s * e.py <= k.boxHalfWidth && s * e.velPy < k.forceLateralYps)) return false;
  // He aims outside where the runner will be, by the contain width, and never inside the runner himself.
  const ahead = s * (e.py + e.velPy * k.pursueLeadS);
  aim(c, edge ? Math.min(k.forceDepthYd, Math.max(e.px, -3)) : k.forceDepthYd, s * Math.max(Math.max(ahead, s * e.py) + k.containWidth, edge ? s * c.startPy : -Infinity)); c.intent.arrival = 'breakdown'; c.intent.moveMode = 'sprint'; face(c, e.px, e.py);
  return true;
}

/** The force gate's outside test: the ball behind the line and outside the box, or moving that way fast. */
function outside(c: Ctx, e: PerceivedEntity): boolean {
  const k = c.k, s = sgn(e.py);
  return e.px < 0 && (s * e.py > k.boxHalfWidth || s * e.velPy >= k.forceLateralYps);
}

function carrierOrBall(c: Ctx): PerceivedEntity | null {
  return seenCarrier(c) ?? c.view.ball();
}

/** The playside sign from the behavior's `playside` parameter: +1 left, -1 right, 0 when the play names none. */
function playside(env: CompileEnv): number {
  const p = env.a.behavior.params['playside'];
  return p === 'left' ? 1 : p === 'right' ? -1 : 0;
}

/** The play's run direction in the play frame, from the slot's scheme params when the play gives no side (0 when unknown). */
function runSide(env: CompileEnv): number {
  const d = env.a.behavior.params['runDirection'];
  return d === 'left' ? 1 : d === 'right' ? -1 : 0;
}

function rushAt(c: Ctx, e: PerceivedEntity | null, track: string): void {
  c.intent.moveMode = 'sprint'; c.intent.arrival = 'through';
  if (e === null) { aim(c, c.self.px - c.k.extend, c.self.py); return; }
  const d = dist(e.px, e.py, c.self.px, c.self.py);
  let py = e.py;
  if (track !== 'straight' && d > 2 * c.k.rushTrackOffset) py += sgn(c.self.py - e.py) * c.k.rushTrackOffset * (track === 'outside' ? 1 : -1);
  aim(c, e.px, py);
  face(c, e.px, e.py);
}

/**
 * A defender running with his man (J4.1.3). On top of him he stays on top: he turns and runs a step ahead of where the
 * man will be before the cushion is gone, and never runs up to a man who is still coming. When the man stops or breaks
 * off under him he drives down to his cushion. (Aiming at his own spot with the ball still to come kept him running
 * deep at full speed after a curl.) Once the man is even or past, he chases the spot a step behind where the man is
 * going, not where the man is: aiming at the man himself from beside him turned the defender across the field while
 * the man ran away.
 */
function coverMan(c: Ctx, e: PerceivedEntity): void {
  const k = c.k;
  c.intent.arrival = 'through'; c.intent.moveMode = 'sprint';
  if (c.self.px > e.px + k.trailOffset) {
    const px = e.px + e.velPx * k.offLeadS + k.offCushion, py = e.py + e.velPy * k.offLeadS;
    if (px > c.self.px) aim(c, px, py);
    else if (e.velPx > k.blockSpeed || c.view.tSinceSnapS < k.releaseDecideS) { aim(c, c.self.px, py); c.intent.arrival = 'arrive'; }
    else { aim(c, e.px + k.offCushion, py); c.intent.arrival = 'breakdown'; }
    return;
  }
  aim(c, e.px - k.trailOffset + e.velPx * k.pursueLeadS, e.py + e.velPy * k.pursueLeadS);
}

function toBall(c: Ctx): void {
  c.intent.moveMode = 'sprint'; c.intent.arrival = 'through';
  const lp = c.view.landingPoint?.();
  if (lp !== undefined && lp !== null) { aim(c, lp.px, lp.py); return; }
  const b = c.view.ball();
  if (b === null) { hold(c); return; }
  const inAir = c.view.ballKind() === 'passInFlight' || c.view.ballKind() === 'kickInFlight';
  if (inAir && !c.offense && c.view.ballKind() === 'passInFlight') {
    // A defender who has not picked the ball up yet has no landing point. He does not run at the ball itself, which early
    // in a deep throw is back toward the passer: a man defender stays with his man, and anyone else breaks toward the
    // line of the throw without giving up his depth.
    const m = c.man === null ? null : c.man(c);
    if (m !== null) { coverMan(c, m); face(c, b.px, b.py); return; }
    if (b.velPx > 0 && b.px < c.self.px) {
      const t = (c.self.px - b.px) / b.velPx;
      aim(c, c.self.px, b.py + b.velPy * t); face(c, b.px, b.py);
      return;
    }
  }
  const lead = inAir ? c.k.pursueLeadS : 0;
  aim(c, b.px + b.velPx * lead, b.py + b.velPy * lead);
  face(c, b.px, b.py);
}

/** Stores the player's spot on the first tick of an action that works from where it started. */
function anchor(c: Ctx, first: boolean, m: number): void {
  if (first || c.mem[m + 2] === 0) { c.mem[m] = c.self.px; c.mem[m + 1] = c.self.py; c.mem[m + 2] = 1; }
}

/** Actions that finish on the tick they fire. They can run before the snap; the others start at the snap. */
export const INSTANT_ACTIONS: ReadonlySet<string> = new Set(['call', 'continue', 'switchBehavior', 'handOffMan', 'takeMan']);

export const ACTIONS: Readonly<Record<string, (a: Args, env: CompileEnv) => ActFn>> = {
  // Movement
  // A defender who runs to a spot (a zone drop, a deep landmark) keeps his eyes on the ball: his eyes go with his
  // hips unless a rule says otherwise (J3.4.1), and a man who ran to his landmark looking downfield never saw the run.
  runPath: () => (c) => {
    followPath(c);
    if (c.offense) return false;
    faceBall(c);
    // A deep zone defender is the top of the coverage: he stays deeper than the deepest receiver coming into his
    // zone (J4.2.1 deepZone "range"). Sitting on his landmark let a go route run past him untouched.
    if (c.behavior === 'deepZone' && c.view.ballKind() === 'held') {
      const k = c.k, lm = c.path.length > 0 ? c.path[c.path.length - 1]! : null, homePy = lm === null ? c.startPy : lm.py;
      let top: PerceivedEntity | null = null, topPx = -Infinity;
      eachOf(c, 0, (e) => {
        if (c.view.receiverNumber(e.slot) === 0 || Math.abs(e.py - homePy) > k.deepZoneHalfWidth) return;
        const at = e.px + e.velPx * k.offLeadS;
        if (at > topPx) { topPx = at; top = e; }
      });
      if (top !== null && topPx + k.offCushion > c.self.px) {
        const t = top as PerceivedEntity;
        aim(c, topPx + k.offCushion, (homePy + t.py + t.velPy * k.offLeadS) / 2); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint';
      }
    }
    return false;
  },
  continue: () => () => true,
  settleInWindow: (_a, env) => {
    const m = env.alloc(3);
    return (c, first) => { anchor(c, first, m); aim(c, c.mem[m]!, c.mem[m + 1]!); c.intent.arrival = 'arrive'; faceBall(c); c.atTarget = true; return false; };
  },
  convertRoute: (a) => {
    const to = str(a, 'to'), px = num(a, 'px'), py = num(a, 'py'), relative = a['relative'] === true;
    const point: ActivePoint = { px, py, kind: str(a, 'kind') as ActivePoint['kind'] };
    // A conversion he runs through carries on straight upfield from its point. With the point alone the last leg was
    // the line from his alignment to it, so a seam bent to the middle kept crossing the field at that angle.
    const on: ActivePoint = { px, py, kind: 'through' };
    const alt: readonly ActivePoint[] = point.kind === 'through' ? [point, on] : [point];
    return (c, first) => {
      if (first) {
        point.px = relative ? c.self.px + px : px; point.py = relative ? c.self.py + py : py;
        on.px = point.px + (c.offense ? 1 : -1) * c.k.extend; on.py = point.py;
        c.path = alt; c.pathIndex = 0; c.atTarget = false; c.technique['conversion'] = to;
      }
      followPath(c);
      return false;
    };
  },
  scrambleDrill: (a, env) => {
    const rule = str(a, 'rule'), qb = env.sel('qb'), m = env.alloc(3);
    return (c, first) => {
      anchor(c, first, m);
      const e = qb(c) ?? carrierOrBall(c);
      c.intent.moveMode = 'sprint'; c.intent.arrival = 'through';
      if (rule === 'deep') aim(c, c.self.px + c.k.extend, c.self.py);
      else if (e === null) hold(c);
      else if (rule === 'comeBack') { aim(c, (c.self.px + e.px) / 2, (c.self.py + e.py) / 2); c.intent.arrival = 'arrive'; } else if (Math.abs(e.velPy) > c.k.moveSpeed) aim(c, c.mem[m]!, c.self.py + sgn(e.velPy) * c.k.extend);
      else hold(c);
      if (e !== null) face(c, e.px, e.py);
      return false;
    };
  },
  dropTo: (a) => {
    const px = num(a, 'px'), py = num(a, 'py');
    return (c) => {
      aim(c, px, py); c.intent.arrival = 'arrive'; c.intent.moveMode = 'backpedal'; faceBall(c);
      c.atTarget = dist(px, py, c.self.px, c.self.py) <= c.k.arriveRadius;
      return false;
    };
  },
  widen: (a, env) => {
    const yd = num(a, 'yd'), m = env.alloc(3);
    return (c, first) => { anchor(c, first, m); aim(c, c.mem[m]!, c.mem[m + 1]! + c.side * yd); c.intent.moveMode = 'shuffle'; faceBall(c); return false; };
  },
  squeeze: (a, env) => {
    const yd = num(a, 'yd'), m = env.alloc(3);
    return (c, first) => {
      anchor(c, first, m);
      const y = c.mem[m + 1]!;
      aim(c, c.mem[m]!, y - sgn(y) * Math.min(yd, Math.abs(y))); c.intent.moveMode = 'shuffle'; faceBall(c);
      return false;
    };
  },
  sink: (a, env) => {
    const yd = num(a, 'yd'), m = env.alloc(3);
    return (c, first) => { anchor(c, first, m); aim(c, c.mem[m]! + (c.offense ? -yd : yd), c.mem[m + 1]!); c.intent.moveMode = 'backpedal'; faceBall(c); return false; };
  },
  carry: (a, env) => {
    const target = env.sel(str(a, 'target')), toDepth = num(a, 'toDepth');
    return (c) => {
      const e = target(c);
      if (e === null || e.px >= toDepth) return true;
      aim(c, e.px + c.k.shoulderOffset, e.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint';
      return false;
    };
  },
  wall: (a, env) => {
    const target = env.sel(str(a, 'target'));
    return (c) => {
      const e = target(c);
      if (e === null) return true;
      aim(c, e.px, e.py - sgn(e.py) * c.k.trailOffset); c.intent.arrival = 'through'; face(c, e.px, e.py);
      return false;
    };
  },
  trail: (a, env) => {
    const target = env.sel(str(a, 'target'));
    return (c) => {
      const e = target(c);
      if (e === null) { hold(c); return false; }
      if (!c.offense) { coverMan(c, e); face(c, e.px, e.py); return false; }
      aim(c, e.px + c.k.trailOffset, e.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, e.px, e.py);
      return false;
    };
  },
  pursue: (a) => {
    const angle = str(a, 'angle');
    return (c) => {
      const seen = carrierOrBall(c);
      if (seen === null) { hold(c); return false; }
      // F8.6.2 rule 1: the force player keeps his job after the ball is caught. While the runner is still behind the
      // line on his side and out of tackling range, the wide defender squeezes to the line outside him (force) instead of
      // chasing a meeting point: the rally took over from the run read about 0.3 s after the pitch catch, so a corner
      // ran at an intercept point and the back turned up outside him (perimeter runs part 6).
      if (!c.offense && angle === 'intercept' && dist(seen.px, seen.py, c.self.px, c.self.py) > c.k.pursueAttackYd && force(c, seen)) return false;
      // A carrier who has run out of his sight is taken to have kept running: the pursuer plays where the man should
      // be by now, not the spot he last saw him, so he turns toward him and picks him up again.
      // What he sees is also a key delay old (J3.2.1), and he plays a running man a step ahead of what he sees.
      const k0 = c.k, lost = seen.staleTicks * TICK_S;
      const ahead = lost + k0.pursueAnticipateS;
      const e = { ...seen, px: seen.px + seen.velPx * ahead, py: seen.py + seen.velPy * ahead };
      // The angle to where he can meet the carrier: the time at which a man at his own pace (or the carrier's, if he is
      // slower or standing) reaches the carrier's line, capped. With no meeting point (a faster carrier going away) he
      // chases the man himself. A fixed lead put a pursuer who was already close ahead of the carrier, running beside him.
      const k = c.k;
      let lead = 0;
      if (angle !== 'direct') {
        // He plans no faster than he can run (J2.1.1 top speed): a man slower than the carrier who planned at the
        // carrier's pace took a meeting point he could never reach. With no meeting point at his own top speed he takes
        // the deepest angle he plans for, to cut the man off downfield. An older view without his top speed plans as before.
        const top = c.view.ownTopSpeedYps ? c.view.ownTopSpeedYps() : 0;
        const rx = e.px - c.self.px, ry = e.py - c.self.py;
        const vs0 = Math.max(speed(c.self), speed(e), k.blockSpeed), vs = top > 0 && top < vs0 ? top : vs0;
        const qa = e.velPx * e.velPx + e.velPy * e.velPy - vs * vs, qb = 2 * (rx * e.velPx + ry * e.velPy), qc = rx * rx + ry * ry;
        if (qa < -1e-9) { const disc = qb * qb - 4 * qa * qc; lead = disc >= 0 ? (-qb - Math.sqrt(disc)) / (2 * qa) : 0; }
        else if (qb < -1e-9) { lead = -qc / qb; if (qa > 1e-9) { const disc = qb * qb - 4 * qa * qc; lead = disc >= 0 ? (-qb - Math.sqrt(disc)) / (2 * qa) : NO_MEET; } }
        else lead = vs < vs0 ? NO_MEET : 0;
        if (lead === NO_MEET) lead = k.pursueMaxLeadS;
        lead = lead > 0 ? Math.min(lead, k.pursueMaxLeadS) : 0;
      }
      let px = e.px + e.velPx * lead;
      let py = e.py + e.velPy * lead;
      // F8.6.2 rule 4 over the top: a defender still on his side of the line, playing a ball behind it from out of tackling
      // range, flows to his meeting point along his own side of the line (no deeper into the backfield than
      // pursue.lineYd), not through the blockers to a spot behind them. Before this the meeting point of a ball moving
      // across the field (a toss, a pitch in the air) was behind the line, and linebackers ran into the line's backs and
      // stood there, 8 yd inside the ball when it reached the line (perimeter runs part 7). Aimed at the line itself, he still
      // ran down into the blockers' backs and stood (0.2-1.5 yd/s at 1.5-2.5 s on a toss): he now drops no more than
      // pursue.overTopDropYd toward the line from where he is, so he runs flat above the trash (part 8).
      if (!c.offense && e.px < 0 && px < -k.pursueLineYd && c.self.px > -k.pursueLineYd && dist(e.px, e.py, c.self.px, c.self.py) > k.pursueAttackYd) px = Math.max(-k.pursueLineYd, c.self.px - k.pursueOverTopDropYd);
      if (angle === 'cutback') py -= sgn(e.velPy) * k.pursueCutback;
      else if (angle === 'insideOut') py -= sgn(py) * k.shoulderOffset;
      else if (angle === 'contain') py = c.side * Math.max(c.side * py + k.containWidth, c.side * c.startPy);
      // Inside tackling range he stops gathering and goes through the man: a tackler who kept breaking down toward a
      // meeting point let a carrier who veered slide past him at arm's length.
      const near = dist(e.px, e.py, c.self.px, c.self.py) <= k.pursueAttackYd;
      aim(c, px, py);
      // The meeting point runs with the carrier: he breaks down relative to it (J2.3.4), not as if it stood still.
      c.intent.targetVelPx = e.velPx; c.intent.targetVelPy = e.velPy;
      c.intent.arrival = near ? 'through' : 'breakdown'; c.intent.moveMode = 'sprint'; face(c, e.px, e.py);
      return false;
    };
  },
  // J4.2.2 / J3.2.2 a second-level defender who reads run comes downhill on it (scrape or fill) instead of waiting for
  // the handoff: he goes to the line on the ball's side of his alignment, square, and plays the runner once the runner
  // is at the line or within tackling range. A defender who stood still until the handoff and then chased a meeting
  // point downfield was never where a climbing lineman could block him, and never met a run at the line.
  fill: (a, env) => {
    const chase = ACTIONS.pursue!({ angle: 'intercept' }, env);
    void a;
    return (c, first) => {
      const k = c.k, seen = seenCarrier(c);
      // A carrier seen only through the ball in his hands (a wide defender whose attention set holds his receiver and the
      // bodies near him, not the runner) is still the carrier. Requiring the runner himself left a corner filling to the
      // line at his own wide spot all play: 0.7% of run tackles v real 9-12% (part 52).
      if (seen !== null && (seen.px >= -k.fillReleaseYd || dist(seen.px, seen.py, c.self.px, c.self.py) <= k.pursueAttackYd)) return chase(c, first);
      { const e = seen ?? c.view.ball(); if (e !== null && force(c, e)) return false; }
      const ball = carrierOrBall(c), by = ball === null ? c.startPy : ball.py;
      let py = c.startPy + Math.max(-k.fillLateralYd, Math.min(k.fillLateralYd, by - c.startPy));
      // F8.6.2 rule 4 on a run going outside: a box defender (aligned inside the wide receivers, within twice the box
      // half-width; a wide corner on the far side stays home) flows with the ball, inside-out, to a point inside where it
      // will be (scrape.insideYd), not within fill.lateralYd of his own spot.
      if (ball !== null && Math.abs(c.startPy) <= 2 * k.boxHalfWidth && outside(c, ball)) { const s = sgn(ball.py); py = s * Math.max(s * py, Math.max(s * ball.py, s * (ball.py + ball.velPy * k.scrapeLeadS)) - k.scrapeInsideYd); }
      // F8.6.1 rule 3: the rest of the fit matches the end's spill or box. On a spill the play-side scraper goes over the
      // top of the end man to the bounce (he owns the ball spilled outside the kick-out); on a box he stays inside the end
      // and the ball is turned back to him. Before this no one scraped outside, so a spilled run bounced free (part 38).
      const sc = scrapeSpot(c);
      if (sc !== null) py = k.vsPullerShoulder < 0 ? sc.end + sc.side * k.gap : sc.side * Math.min(sc.side * py, sc.side * sc.end - k.gap);
      aim(c, k.fillDepthYd, py); c.intent.arrival = 'breakdown'; faceBall(c);
      return false;
    };
  },
  fit: (a, env) => {
    const gap = str(a, 'gap'), side = str(a, 'side'), shoulder = str(a, 'shoulder') === 'outside' ? 1 : -1;
    // F8.6.1 the call's spill or box setting against a puller; absent, the defense's default (`fit.vsPullerShoulder`).
    const vs = str(a, 'vsPuller');
    const line = new Float64Array(SLOTS_PER_TEAM);
    const chase = ACTIONS.pursue!({ angle: 'intercept' }, env);
    // The puller he took on: once locked up with him he keeps the same half (F8.6.1), so the leverage he chose holds.
    let pulled = -1;
    return (c, first) => {
      if (first) pulled = -1;
      const k = c.k, s = side === 'left' ? 1 : side === 'right' ? -1 : side === 'away' ? -c.side : c.side;
      // "Defend the assigned gap, then pursue" (runFit, J4.2.1; F8 run fits): he holds his gap until the runner has the
      // ball at the line or is within tackling range, then plays the runner, through his block if he is in one. Before
      // this a fitted lineman stood in his gap all play, so linemen made almost no tackles on runs wide of them.
      const seen = seenCarrier(c);
      if (seen !== null && seen.slot >= 0 && c.view.believedCarrierSlot() === seen.slot && (seen.px >= -k.fillReleaseYd || dist(seen.px, seen.py, c.self.px, c.self.py) <= k.pursueAttackYd)) return chase(c, first);
      // F8.6.1 a puller or lead blocker coming at him: he spills (wrong-arms) or boxes him by the call. Before this he
      // played a kick-out like any block and was logged out of the hole, so counter got through it clean (part 36).
      const tech = vs === 'spill' ? -1 : vs === 'box' ? 1 : vs === 'none' ? 0 : k.vsPullerShoulder;
      if (tech !== 0) {
        const held = c.view.lockedWith ? c.view.lockedWith() : -1;
        const b = held >= 0 && held === pulled ? c.view.entity(held) : pullerAt(c);
        if (b !== null) {
          pulled = b.slot;
          c.technique['blockDefeat'] = tech < 0 ? 'spill' : 'box';
          aim(c, b.px, b.py + c.side * tech * k.shoulderOffset); c.intent.arrival = 'through'; face(c, b.px, b.py);
          return false;
        }
      }
      // The offensive line as he sees it: players near the line of scrimmage, the centre nearest the ball.
      let centre = 0, centreD = Infinity, n = 0;
      eachOf(c, 0, (e) => {
        if (Math.abs(e.px) > k.onLineDepth || Math.abs(e.py) > k.boxHalfWidth) return;
        if (Math.abs(e.py) < centreD) { centreD = Math.abs(e.py); centre = e.py; }
        line[n++] = e.py;
      });
      // The linemen on the called side, nearest the centre first.
      let l1 = NaN, l2 = NaN, l3 = NaN;
      for (let i = 0; i < n; i++) {
        const d = (line[i]! - centre) * s;
        if (d <= 0) continue;
        if (!(d >= (l1 - centre) * s)) { l3 = l2; l2 = l1; l1 = line[i]!; } else if (!(d >= (l2 - centre) * s)) { l3 = l2; l2 = line[i]!; } else if (!(d >= (l3 - centre) * s)) l3 = line[i]!;
      }
      const or = (v: number, from: number): number => (v === v ? v : from + s * k.gap);
      const a1 = or(l1, centre), a2 = or(l2, a1), a3 = or(l3, a2);
      let py: number;
      switch (gap) {
        case 'A': py = (centre + a1) / 2; break;
        case 'B': py = (a1 + a2) / 2; break;
        case 'C': py = (a2 + a3) / 2; break;
        case 'D': py = a3 + s * k.gap; break;
        default: py = (l3 === l3 ? l3 : l2 === l2 ? l2 : l1 === l1 ? l1 : centre) + s * k.containWidth; break;
      }
      // F8 one-gap: a lineman fires into his gap and goes upfield through it (he penetrates); a linebacker fills it at
      // the line. Aiming linemen at the line itself stopped every one of them there, so no run was met in the backfield.
      const px = Math.abs(c.startPx) <= k.onLineDepth ? -k.fitPenetrate : 0;
      aim(c, px, py + s * shoulder * k.shoulderOffset); c.intent.arrival = 'breakdown'; faceBall(c);
      c.atTarget = dist(c.tp.px, c.tp.py, c.self.px, c.self.py) <= k.arriveRadius;
      return false;
    };
  },
  spill: () => (c) => meetBlocker(c, -1, 'spill'),
  box: () => (c) => meetBlocker(c, 1, 'box'),
  contain: () => (c) => {
    const e = carrierOrBall(c);
    if (e === null) { hold(c); return false; }
    aim(c, e.px, c.side * Math.max(c.side * e.py + c.k.containWidth, c.side * c.startPy)); c.intent.arrival = 'breakdown'; face(c, e.px, e.py);
    return false;
  },
  rush: (a, env) => {
    const track = str(a, 'track'), plan = str(a, 'plan'), qb = env.sel('qb');
    return (c, first) => {
      if (first && plan !== '') c.technique['rushMove'] = plan;
      rushAt(c, qb(c) ?? carrierOrBall(c), track);
      return false;
    };
  },
  stuntPath: (_a, env) => {
    const qb = env.sel('qb');
    return (c) => {
      if (c.pathIndex < c.path.length) { followPath(c); if (c.pathIndex < c.path.length) return false; }
      rushAt(c, qb(c) ?? carrierOrBall(c), 'straight');
      return false;
    };
  },
  peelToBack: () => (c, first) => {
    if (first) {
      const carrier = c.view.believedCarrierSlot(), k = c.k;
      const back = nearestOf(c, 0, (e) => e.slot !== carrier && e.px <= k.flatDepth && Math.abs(e.py) <= 2 * k.boxHalfWidth && speed(e) > k.blockSpeed);
      if (back === null || back.slot === -1) return true;
      c.man = SLOT_SELS[back.slot]!;
    }
    const e = c.man === null ? null : c.man(c);
    if (e === null) return true;
    aim(c, e.px, e.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, e.px, e.py);
    return false;
  },
  greenDog: (_a, env) => {
    const qb = env.sel('qb');
    return (c) => {
      const e = c.man === null ? null : c.man(c);
      if (e === null) { hold(c); return false; }
      const k = c.k;
      if (c.view.tSinceSnapS >= k.releaseDecideS && e.px <= k.onLineDepth && speed(e) < k.blockSpeed) { rushAt(c, qb(c) ?? carrierOrBall(c), 'straight'); return false; }
      aim(c, e.px + k.trailOffset, e.py); c.intent.arrival = 'through'; face(c, e.px, e.py);
      return false;
    };
  },
  spy: (a, env) => {
    const depth = num(a, 'depth'), qb = env.sel('qb');
    return (c) => {
      const e = qb(c) ?? carrierOrBall(c);
      if (e === null) { hold(c); return false; }
      aim(c, depth > 0 ? depth : c.k.spyDepth, e.py); c.intent.arrival = 'arrive'; c.intent.moveMode = 'shuffle'; face(c, e.px, e.py);
      return false;
    };
  },

  // Blocking
  block: (a, env) => {
    const target = env.sel(str(a, 'target')), type = str(a, 'type'), ps = playside(env);
    // A down block takes the first man on the line head-up or inside him, away from the play (F4 gap schemes), not
    // the nearest man: a guard with a 3-technique outside him blocks down on the nose and leaves the 3 to the tackle.
    // Before this the guard took the 3 from the wrong side and the tackle had no one.
    const sp = env.a.behavior.params['side'], downDir = ps !== 0 ? ps : sp === 'left' ? 1 : sp === 'right' ? -1 : runSide(env);
    const cm = type === 'crack' ? env.alloc(1) : -1;
    return (c, first) => {
      if (first) { c.technique['runBlock'] = type === 'crack' ? 'down' : type; if (cm >= 0) c.mem[cm] = -1; }
      if (type === 'holdUp') return holdUp(c, target(c) ?? nearestOf(c, c.oppStart));
      // A crack (F4.6.1 crack toss, F12 crack-replace): the wide receiver comes inside and blocks the first defender off
      // the line inside him (the outside linebacker, the apex player or the safety coming down), never the corner over
      // him, who is the pulling tackle's. He keeps the man he picked. Before this the receiver's down block found no one on
      // the line within reach and fell back on the nearest defender, the corner, so the linebacker was free on every toss.
      if (type === 'crack') {
        const k = c.k; let e = c.mem[cm]! >= 0 ? c.view.entity(c.mem[cm]!) : null;
        if (e === null) {
          const w = Math.abs(c.self.py), sd = sgn(c.self.py);
          e = nearestOf(c, c.oppStart, (x) => x.px > k.onLineDepth && x.px <= k.crackDepthYd && Math.abs(x.py) < w - k.gap && x.py * sd > -k.gap);
          if (e !== null) c.mem[cm] = e.slot;
        }
        if (e === null) e = target(c);
        if (e === null) { hold(c); return false; }
        aim(c, e.px, e.py - sgn(c.self.py) * c.k.shoulderOffset); c.intent.arrival = 'through'; face(c, e.px, e.py);
        return false;
      }
      // A reach takes the man head-up or in his play-side gap (F4 zone rules), on the line first, else the nearest
      // man off the ball on that side; never the man inside him, who is the next blocker's.
      const e = type === 'down' && downDir !== 0
        ? (nearestOf(c, c.oppStart, (x) => x.px <= c.k.onLineDepth && (x.py - c.self.py) * downDir <= c.k.headUp && (c.self.py - x.py) * downDir <= c.k.downReach) ?? target(c))
        : type === 'reach' && downDir !== 0
          ? (nearestOf(c, c.oppStart, (x) => x.px <= c.k.onLineDepth && (x.py - c.self.py) * downDir > -c.k.headUp && (x.py - c.self.py) * downDir <= c.k.gap)
            ?? nearestOf(c, c.oppStart, (x) => (x.py - c.self.py) * downDir > -c.k.headUp && dist(x.px, x.py, c.self.px, c.self.py) <= c.k.scanRange)
            ?? target(c))
          : target(c);
      if (e === null) { hold(c); return false; }
      const off = c.k.shoulderOffset;
      let py = e.py;
      if (type === 'reach' || type === 'cutOff') py += (ps !== 0 ? ps : sgn(e.py - c.self.py)) * off;
      else if (type === 'kickOut') py -= (ps !== 0 ? ps : sgn(e.py - c.self.py)) * off;
      aim(c, e.px, py); c.intent.arrival = 'through'; face(c, e.px, e.py);
      return false;
    };
  },
  comboTo: (a, env) => {
    const target = env.sel(str(a, 'target')), m = env.alloc(1);
    return (c, first) => {
      if (first) { c.mem[m] = c.view.tSinceSnapS; c.technique['runBlock'] = 'combo'; }
      const k = c.k;
      // Combo to the linebacker (J4, J6.3.2): on the down lineman until the linebacker shows at the level of the
      // double or the hold runs out, then up to him. The engine lets go of the double on the same rule.
      const lb = nearestOf(c, c.oppStart, (e) => e.px > k.onLineDepth);
      if (c.view.tSinceSnapS - c.mem[m]! >= k.comboHoldS || (lb !== null && -lb.velPx >= k.comboCommitSpeed && dist(lb.px, lb.py, c.self.px, c.self.py) <= k.comboCommitYd)) { climbTo(c); return false; }
      const down = nearestOf(c, c.oppStart, (e) => e.px <= k.onLineDepth);
      const e = down ?? target(c);
      if (e === null) { hold(c); return false; }
      aim(c, e.px, e.py); c.intent.arrival = 'through'; face(c, e.px, e.py);
      return false;
    };
  },
  pull: (a, env) => {
    const type = str(a, 'type'), m = env.alloc(1);
    return (c, first) => {
      if (first) { c.technique['runBlock'] = type === 'kick' || type === 'force' ? 'kickOut' : 'lead'; c.mem[m] = -1; }
      const k = c.k;
      const near = nearestOf(c, c.oppStart, (e) => type === 'kick' || e.px > k.onLineDepth);
      // A kick-out puller runs his whole path to the end man before he picks him: the down linemen he passes
      // on the way belong to the down blocks. A wrapping puller turns up early on a linebacker who shows at the hole.
      // He turns up only on a man ahead of him along the pull: a linebacker filling the gap he left behind is the
      // back-side blockers' man, and chasing him put the puller back where he started.
      const n = c.path.length, along = n > 0 ? sgn(c.path[n - 1]!.py - c.startPy) : 0;
      // Kick-out (F4 gap schemes): after the flat step he finds the end man, the first defender at the kick spot not
      // already in a teammate's block, and attacks him inside-out on his inside shoulder. Before this he ran to a fixed
      // spot 4 yd wide and the end who squeezed, or the linebacker who filled, was inside him.
      // The end man is the first defender outside the last down block (edgePy, bound from the line's alignments), on the
      // line or off it: an outside linebacker or a safety when no one lines up outside the tight end. Before this he took
      // the man nearest his path's end in the C gap, found them all blocked and stalled on an engaged man.
      // F4.6.1 crack toss: the play-side tackle pulls around the crack onto the force player, the first free defender
      // outside the edge, and takes him the way the kick-out does (inside-out, or a log once he squeezes inside). As a
      // plain lead he looked for a man only at his path's end and within 3 yd of it; the corner forcing 4 to 6 yd wider
      // was never blocked (68% of crossed tosses the puller blocked no one; perimeter runs part 4).
      if ((type === 'kick' || type === 'force') && n > 0 && c.pathIndex >= 1) {
        const end = c.path[n - 1]!, ep = c.a.behavior.params['edgePy'], edge = typeof ep === 'number' ? ep : end.py;
        // Once he has his man he stays on him (F4: "if the end squeezes, log him and the puller goes around"): inside-out
        // while the man is outside the last down block, on his outside shoulder (a log) once he has squeezed inside it.
        // Before this he dropped a scraping outside linebacker the moment he crossed the edge and ran past him.
        const heldBy = (e: PerceivedEntity): boolean => { let h = false; eachOf(c, c.ownStart, (o) => { if (dist(o.px, o.py, e.px, e.py) <= k.blockedYd) h = true; }); return h; };
        const mine = c.mem[m]! >= 0 ? c.view.entity(c.mem[m]!) : null;
        if (mine !== null && !heldBy(mine)) {
          const outside = (mine.py - edge) * along >= -k.headUp;
          aim(c, mine.px, mine.py + (outside ? -along : along) * k.shoulderOffset); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, mine.px, mine.py);
          return false;
        }
        let tgt: typeof near = null, bd = Infinity;
        if (type === 'force') {
          // The force player is the widest free defender outside the edge: a corner rolled up or a safety come down. A
          // linebacker scraping inside it is the crack's man.
          let wide = -Infinity;
          eachOf(c, c.oppStart, (e) => {
            if (e.px > k.leadScan || (e.py - edge) * along < 0) return;
            let held = false;
            eachOf(c, c.ownStart, (o) => { if (dist(o.px, o.py, e.px, e.py) <= k.blockedYd) held = true; });
            if (!held && e.py * along > wide) { wide = e.py * along; tgt = e; }
          });
        }
        if (type !== 'force') eachOf(c, c.oppStart, (e) => {
          if (e.px > k.kickScan || (e.py - edge) * along < -k.headUp) return;
          let held = false;
          eachOf(c, c.ownStart, (o) => { if (dist(o.px, o.py, e.px, e.py) <= k.blockedYd) held = true; });
          if (held) return;
          const d = dist(e.px, e.py, 0, edge);
          if (d <= k.kickScan && d < bd) { bd = d; tgt = e; }
        });
        if (tgt !== null) {
          const t = tgt as NonNullable<typeof near>;
          c.mem[m] = t.slot;
          aim(c, t.px, t.py - along * k.shoulderOffset); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, t.px, t.py);
          return false;
        }
        // No end man within reach (the end is in the tight end's down block or crossed the tackle's face): he keeps going
        // outside off the down blocks and takes the next support player outside them, an outside linebacker, a force
        // player or a rolled-down safety, inside-out (F4 part 43: "if the EMLOS crosses the tackle's face, work up field
        // and block the outside linebacker"; the kick-out takes the primary support). The playside inside linebacker is
        // the wrapping guard's man. Part 41 sent him inside onto that linebacker, which doubled the guard's man and left
        // the force player free.
        let sp: typeof near = null, bs = Infinity;
        eachOf(c, c.oppStart, (e) => {
          if (e.px > k.leadScan || (e.py - edge) * along < -k.headUp) return;
          let held = false;
          eachOf(c, c.ownStart, (o) => { if (dist(o.px, o.py, e.px, e.py) <= k.blockedYd) held = true; });
          if (held) return;
          const d = dist(e.px, e.py, 0, edge);
          if (d <= k.leadScan && d < bs) { bs = d; sp = e; }
        });
        if (sp !== null) {
          const e = sp as NonNullable<typeof near>, t = Math.min(dist(e.px, e.py, c.self.px, c.self.py) / k.climbClosingYps, k.pursueMaxLeadS);
          c.mem[m] = e.slot;
          aim(c, e.px + e.velPx * t, e.py + e.velPy * t - along * k.shoulderOffset); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, e.px, e.py);
          return false;
        }
      }
      // A wrapping puller blocks the first defender who shows at the hole and is not in a teammate's block, a
      // linebacker who has filled down into the line included (F4: "wrap for the first wrong colour"). Before this he
      // looked only past the line, passed a filled linebacker by and doubled a man a down block already had.
      if (type !== 'kick' && n > 0 && c.pathIndex >= n - 1) {
        let w: typeof near = null, bd = Infinity;
        eachOf(c, c.oppStart, (e) => {
          if (e.px > k.kickScan || (along !== 0 && (e.py - c.self.py) * along < -k.headUp)) return;
          let held = false;
          eachOf(c, c.ownStart, (o) => { if (dist(o.px, o.py, e.px, e.py) <= k.blockedYd) held = true; });
          if (held) return;
          const d = dist(e.px, e.py, c.self.px, c.self.py);
          if (d <= 2 * k.engageRange && d < bd) { bd = d; w = e; }
        });
        if (w !== null) {
          const t = w as NonNullable<typeof near>;
          aim(c, t.px, t.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, t.px, t.py);
          return false;
        }
      }
      const shows = type !== 'kick' && near !== null && c.pathIndex >= n - 1 && (along === 0 || (near.py - c.self.py) * along >= 0) && dist(near.px, near.py, c.self.px, c.self.py) <= 2 * k.engageRange;
      if (c.pathIndex < c.path.length && !shows) { followPath(c); if (c.pathIndex < c.path.length) return false; }
      if (near === null) { followPath(c); return false; }
      // No free man outside the last down block: a kick-out puller does not join a block a teammate already has (he
      // stalled there on most power plays); he turns up at the hole on the first free defender, else holds the hole.
      if (type === 'kick') {
        let w: PerceivedEntity | null = null, bd = Infinity;
        eachOf(c, c.oppStart, (e) => {
          let held = false;
          eachOf(c, c.ownStart, (o) => { if (dist(o.px, o.py, e.px, e.py) <= k.blockedYd) held = true; });
          if (held) return;
          const d = dist(e.px, e.py, c.self.px, c.self.py);
          if (d <= k.kickScan && d < bd) { bd = d; w = e; }
        });
        if (w === null) { hold(c); return false; }
        const t = w as NonNullable<typeof near>;
        aim(c, t.px, t.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, t.px, t.py);
        return false;
      }
      aim(c, near.px, near.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, near.px, near.py);
      return false;
    };
  },
  passSet: (a, env) => {
    const type = str(a, 'type'), rusher = env.sel('nearestRusher');
    return (c, first) => {
      if (first && type !== '') c.technique['passSet'] = type;
      // A man already locked up with a rusher stays on him: he does not leave him for another, or give ground away from him.
      const held = c.view.lockedWith ? c.view.lockedWith() : -1, mine = held >= 0 ? c.view.entity(held) : null;
      const k = c.k, e = mine ?? (c.man === null ? null : c.man(c)) ?? rusher(c);
      if (type === 'kick') {
        // F12 field goal and try protection: jab down with the inside foot, keep the outside foot planted and give no
        // ground; the inside gap is his. A rusher who wins the contest pushes him back; he never drops on his own.
        const toBall = c.startPy > 0 ? -1 : c.startPy < 0 ? 1 : 0;
        aim(c, c.startPx - k.passSetKickStep, c.startPy + toBall * k.passSetKickStep);
        c.intent.arrival = 'arrive'; c.intent.moveMode = 'shuffle';
        if (e !== null) face(c, e.px, e.py);
        return false;
      }
      const px = c.startPx - k.passSetDepth;
      c.intent.arrival = 'arrive'; c.intent.moveMode = 'shuffle';
      if (e === null) { aim(c, px, c.startPy); return false; }
      face(c, e.px, e.py);
      // The spot he protects: the middle of the pocket at the quarterback's depth (F6: stay between the rusher and the launch point).
      const dx = -k.passSetPocketDepth - e.px, dy = -e.py, len = dist(-k.passSetPocketDepth, 0, e.px, e.py);
      if (mine === null && e.px > px + k.passSetMirrorGap && len > 0) {
        // The rusher has not reached the set depth: wait at it, on his line to the pocket, no wider than a gap from the start.
        const py = e.py + dy * ((e.px - px) / (e.px + k.passSetPocketDepth));
        aim(c, px, Math.max(c.startPy - k.gap, Math.min(c.startPy + k.gap, py)));
        return false;
      }
      // He is at the set depth or past it: give ground with him, staying on his line to the pocket at arm's length.
      if (len > k.passSetMirrorGap) aim(c, e.px + (dx / len) * k.passSetMirrorGap, e.py + (dy / len) * k.passSetMirrorGap);
      else aim(c, c.self.px, c.self.py);
      c.intent.arrival = 'through';
      return false;
    };
  },
  slide: (a) => {
    const d = str(a, 'dir') === 'left' ? 1 : -1;
    return (c) => {
      const k = c.k, px = c.startPx - k.passSetDepth;
      const e = nearestOf(c, c.oppStart, (x) => (x.py - c.startPy) * d >= -k.headUp && x.px <= k.walkedUpDepth && dist(x.px, x.py, c.self.px, c.self.py) <= k.scanRange);
      if (e === null) aim(c, px, c.startPy + d * k.gap);
      else { aim(c, px, c.startPy + d * Math.max(0, Math.min(2 * k.gap, (e.py - c.startPy) * d))); face(c, e.px, e.py); }
      c.intent.arrival = 'arrive'; c.intent.moveMode = 'shuffle';
      return false;
    };
  },
  chipThenRelease: (_a, env) => {
    const m = env.alloc(1), rusher = env.sel('nearestRusher');
    return (c, first) => {
      if (first) c.mem[m] = c.view.tSinceSnapS;
      const e = c.view.tSinceSnapS - c.mem[m]! < c.k.chipHoldS ? rusher(c) : null;
      if (e !== null && dist(e.px, e.py, c.self.px, c.self.py) <= 2 * c.k.engageRange) { aim(c, e.px, e.py); c.intent.arrival = 'through'; return false; }
      followPath(c);
      return false;
    };
  },
  scan: () => (c) => {
    const k = c.k;
    let best: PerceivedEntity | null = null;
    eachOf(c, c.oppStart, (e) => {
      if (e.velPx >= 0 || dist(e.px, e.py, c.self.px, c.self.py) > k.scanRange) return;
      if (best === null || Math.abs(e.py) < Math.abs(best.py)) best = e;
    });
    c.intent.moveMode = 'shuffle';
    if (best === null) { aim(c, c.startPx - k.passSetDepth, c.startPy); return false; }
    const e = best as PerceivedEntity;
    aim(c, e.px, e.py); c.intent.arrival = 'through'; face(c, e.px, e.py);
    return false;
  },
  cutOff: (a, env) => {
    const target = env.sel(str(a, 'target')), ps = playside(env);
    return (c, first) => {
      if (first) c.technique['runBlock'] = 'cutOff';
      const e = target(c);
      if (e === null) { hold(c); return false; }
      aim(c, e.px, e.py + (ps !== 0 ? ps : -sgn(e.py)) * c.k.shoulderOffset); c.intent.arrival = 'through'; face(c, e.px, e.py);
      return false;
    };
  },
  climb: () => (c) => { climbTo(c); return false; },

  // Ball
  // With the ball still in a passer's or runner's hands there is no ball to break on: a coverage defender sent to
  // "drive on" a threat plays the nearest receiver, a step on top of him, until the ball is thrown. (Running at the
  // held ball sent flat defenders after the quarterback.)
  breakOnBall: (_a, env) => {
    const m = env.alloc(1);
    return (c, first) => {
      // Decided when the action starts: a ball that came loose and was fallen on is still a ball to get to.
      if (first) { const holder = c.view.ballKind() === 'held' ? seenCarrier(c) : null; c.mem[m] = !c.offense && holder !== null && holder.slot < SLOTS_PER_TEAM && holder.px <= 0 ? 1 : 0; }
      if (c.mem[m] === 1 && c.view.ballKind() === 'held') {
        const e = nearestOf(c, 0, (x) => c.view.receiverNumber(x.slot) > 0);
        if (e === null) { hold(c); return false; }
        aim(c, e.px + c.k.trailOffset, e.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; face(c, e.px, e.py);
        return false;
      }
      // Until he has picked the ball up in the air he has no landing point: a receiver keeps running his route. Aiming
      // at the ball itself turned him back toward the passer for the first part of every deep throw.
      if (c.offense && c.view.ballKind() === 'passInFlight' && (c.view.landingPoint?.() ?? null) === null) { followPath(c); return false; }
      toBall(c); return false;
    };
  },
  playHands: () => (c, first) => {
    if (first) c.technique['ballPlay'] = 'playHands';
    const e = c.man === null ? null : c.man(c);
    if (e === null) { toBall(c); return false; }
    if (c.offense) { aim(c, e.px, e.py); c.intent.arrival = 'through'; c.intent.moveMode = 'sprint'; }
    else coverMan(c, e);
    faceBall(c);
    return false;
  },
  strip: () => (c, first) => {
    if (first) c.technique['ballPlay'] = 'strip';
    const e = carrierOrBall(c);
    if (e === null) { hold(c); return false; }
    aim(c, e.px, e.py); c.intent.arrival = 'breakdown'; face(c, e.px, e.py);
    return false;
  },
  secure: () => (c, first) => { if (first) c.technique['ballPlay'] = 'secure'; c.intent.effort = c.k.secureEffort; return false; },
  getDown: () => (c, first) => { if (first) c.technique['ballPlay'] = 'getDown'; hold(c); c.intent.moveMode = 'down'; return false; },
  getOutOfBounds: () => (c) => {
    aim(c, c.self.px + (c.offense ? 1 : -1) * c.k.arriveRadius, c.self.py + sgn(c.self.py) * c.k.sidelineRun);
    c.intent.arrival = 'through'; c.intent.moveMode = 'sprint';
    return false;
  },
  stayInBounds: () => (c) => {
    aim(c, c.self.px + (c.offense ? 1 : -1) * c.k.extend, c.self.py - sgn(c.self.py) * c.k.containWidth);
    c.intent.arrival = 'through'; c.intent.moveMode = 'sprint';
    return false;
  },
  signalFairCatch: () => (c, first) => { if (first) c.calls.push('signal.fairCatch'); toBall(c); c.intent.arrival = 'arrive'; return false; },
  fieldTheKick: () => (c) => { toBall(c); c.intent.arrival = 'arrive'; return false; },
  letTheKickGo: () => (c) => {
    const b = c.view.landingPoint?.() ?? c.view.ball();
    if (b === null || b === undefined) { hold(c); return false; }
    const d = dist(b.px, b.py, c.self.px, c.self.py);
    if (d >= c.k.kickClearance) { hold(c); return false; }
    if (d === 0) aim(c, c.self.px, c.self.py + c.side * c.k.kickClearance);
    else aim(c, c.self.px + ((c.self.px - b.px) / d) * c.k.kickClearance, c.self.py + ((c.self.py - b.py) / d) * c.k.kickClearance);
    c.intent.arrival = 'through';
    return false;
  },
  downThePunt: () => (c) => {
    const b = c.view.ball();
    if (b === null) { hold(c); return false; }
    aim(c, b.px, b.py); c.intent.arrival = 'breakdown'; c.intent.moveMode = 'sprint';
    return false;
  },
  slideDown: () => (c, first) => { if (first) c.technique['ballPlay'] = 'slide'; hold(c); c.intent.moveMode = 'down'; return false; },

  // Communication
  call: (a) => { const name = str(a, 'name'); return (c, first) => { if (first) c.calls.push(name); return true; }; },

  // Control
  switchBehavior: (a) => {
    const to = str(a, 'to');
    return (c, first) => { if (first && isBehavior(to)) { c.behavior = to; c.stateIndex = 0; } return true; };
  },
  handOffMan: (a) => { const to = str(a, 'to'); return (c, first) => { if (first) { c.calls.push(`passOff.${to}`); c.man = null; } return true; }; },
  takeMan: (a, env) => { const target = env.sel(str(a, 'target')); return (c, first) => { if (first) c.man = target; return true; }; },
  stop: () => (c) => { hold(c); c.intent.effort = 0; c.intent.moveMode = 'stance'; return false; },
};

/**
 * F8.6.1 the puller or lead blocker coming at him: an opponent in the backfield, inside him, crossing toward his side at
 * `pullerLateral` or faster and closing on him, within scan range. A base or down block comes from in front or outside,
 * so it is not one. Null when none.
 */
function pullerAt(c: Ctx): PerceivedEntity | null {
  const k = c.k, me = c.self;
  return nearestOf(c, c.oppStart, (e) => {
    if (e.px > 0 || (e.py - me.py) * c.side >= 0 || e.velPy * c.side < k.pullerLateral) return false;
    const d = dist(e.px, e.py, me.px, me.py);
    return d <= k.scanRange && ((me.px - e.px) * e.velPx + (me.py - e.py) * e.velPy) > 0;
  });
}

/**
 * F8.6.1 rule 3: when a puller crosses the backfield (an opponent behind the line moving across at `pullerLateral` or
 * faster), the play side is his direction and the end man is the outermost defender on the line on that side, inside
 * the box. The scraper is the off-the-ball defender on that side nearest the end: only he answers the end's technique,
 * so the inside fits stay where they are. Null when no puller shows or this player is not the scraper.
 */
function scrapeSpot(c: Ctx): { side: 1 | -1; end: number } | null {
  const k = c.k, me = c.self;
  const carrier = c.view.believedCarrierSlot();
  const p = nearestOf(c, c.oppStart, (e) => e.slot !== carrier && e.px <= 0 && Math.abs(e.velPy) >= k.pullerLateral && Math.abs(e.py) <= k.boxHalfWidth);
  if (p === null) return null;
  const side = sgn(p.velPy);
  let end = NaN;
  eachOf(c, c.ownStart, (e) => { if (e.px <= k.onLineDepth && e.py * side > 0 && Math.abs(e.py) <= k.boxHalfWidth && !(e.py * side <= end * side)) end = e.py; });
  if (end !== end || me.px <= k.onLineDepth || me.py * side < -k.gap) return null;
  const mine = Math.abs(me.py - end) + Math.abs(me.px);
  let closer = false;
  eachOf(c, c.ownStart, (e) => { if (e.px > k.onLineDepth && e.px <= k.boxDepth && e.py * side >= -k.gap && Math.abs(e.py - end) + Math.abs(e.px) < mine) closer = true; });
  return closer ? null : { side, end };
}

/** Spill and box (J6: the defender's technique against a lead or pulling block). `shoulder` is -1 inside, +1 outside. */
function meetBlocker(c: Ctx, shoulder: 1 | -1, name: string): boolean {
  c.technique['blockDefeat'] = name;
  const k = c.k;
  // The blocker coming at him: the nearest opponent whose movement closes on him.
  const b = nearestOf(c, c.oppStart, (e) => (c.self.px - e.px) * e.velPx + (c.self.py - e.py) * e.velPy > 0 && dist(e.px, e.py, c.self.px, c.self.py) <= k.scanRange);
  if (b === null) { hold(c); return false; }
  aim(c, b.px, b.py + sgn(b.py) * shoulder * k.shoulderOffset); c.intent.arrival = 'through'; face(c, b.px, b.py);
  return false;
}
