// Ink figures: top-down football players drawn in code (visual overhaul part 2, MA-101; O6.3.1 keeps the
// marker shapes as the accessible option). The style follows the Myth and Blood review (MB-1, MB-3):
// flat fills inside a dark ink edge, a ground shadow that never rotates, and a stride cycle. Nothing is
// copied from that game: these are football players seen from above (helmet with a centre stripe and a
// facemask bar, wide shoulder pads, sleeves, pants, cleats).
//
// Every pose comes from the film record only (O2.3.3, O6.4.1 rule 1): the move mode, hips heading, helmet
// gaze, the ball carrier and the visible throw and catch events. The legs move with the distance the
// engine moved the player, so a figure never runs in place and never slides: when the record stops, the
// stride stops. No colour is written here; every colour is a token from the field palette or the team
// colours, mixed in code (O6.2.1).
import { mixColour, contrastRatio } from './colours.ts';
import type { Canvas2DLike } from './renderer.ts';
import type { FilmFrames } from './format.ts';
import type { TeamColours } from './types.ts';
import type { FieldPalette } from './colours.ts';

export type FigurePose = 'stance' | 'threePoint' | 'run' | 'sprint' | 'backpedal' | 'shuffle' | 'engaged' | 'down' | 'carry' | 'throw' | 'catch';

/** Colours of one side's uniform, built once per play (every one a token or a team colour, mixed in code). */
export interface Uniform {
  readonly jersey: string;
  readonly helmet: string;
  /** Helmet centre stripe and sleeve stripes. */
  readonly stripe: string;
  /** Jersey number colour: the trim when it reads at 3:1 on the jersey, else white or black. */
  readonly number: string;
  readonly pants: string;
  readonly mask: string;
  readonly ink: string;
  readonly tape: string;
  readonly cleat: string;
  /** The ground ring under the figure: the jersey, or the line colour when the jersey fails on the turf. */
  readonly ring: string;
}

/** The trim that reads best on `on`: the team's own colour when it reaches 2:1, else white or black ink. */
function trimOn(on: string, team: string, pal: FieldPalette): string {
  if (contrastRatio(team, on) >= 2) return team;
  return contrastRatio(pal.lines, on) >= contrastRatio(pal.inkDark, on) ? pal.lines : pal.inkDark;
}

/** A uniform: `jersey` the shirt, `team` the colour on the helmet and the trim. */
export function uniformFor(jersey: string, team: string, pal: FieldPalette, minContrast = 3): Uniform {
  const helmet = team;
  return {
    jersey,
    helmet,
    stripe: trimOn(jersey === team ? helmet : jersey, jersey === team ? pal.lines : team, pal),
    number: jersey !== team && contrastRatio(team, jersey) >= 3 ? team : pal.lines,
    // Period pants: a pale shade of the team colour (plan 2.1, classic 1970s-80s kit).
    pants: mixColour(team, pal.lines, 0.62),
    mask: mixColour(pal.lines, pal.shadow, 0.3),
    ink: pal.inkDark,
    tape: pal.lines,
    cleat: pal.inkDark,
    ring: contrastRatio(jersey, pal.turf) >= minContrast ? jersey : pal.lines,
  };
}

/**
 * Uniforms for both sides (D-01: 0 home, 1 visitor), the way the period dressed them: the home side in its
 * colour, the visitors in their colour when the two read apart (O2.3.2's 3:1), else in road whites with
 * their colour as trim. When even whites do not read against a light home colour, the home side wears a
 * dark shade of its colour. The figures carry a ground ring, so a dark jersey on the turf stays findable
 * (I9.1.1); the marker shapes keep the stricter turf rule in `resolveTeamColours`.
 */
export function kitsFor(home: TeamColours, away: TeamColours, pal: FieldPalette, minContrast: number): [Uniform, Uniform] {
  const whites = pal.lines;
  let h = home.primary, a = away.primary;
  if (contrastRatio(h, a) < minContrast) {
    a = whites;
    if (contrastRatio(h, a) < minContrast) h = mixColour(home.primary, pal.shadow, 0.6);
  }
  return [uniformFor(h, home.primary, pal, minContrast), uniformFor(a, away.primary, pal, minContrast)];
}

/** One figure to draw, in screen pixels and screen angles (0 = screen right, clockwise positive). */
export interface FigureSpec {
  readonly x: number;
  readonly y: number;
  /** Body unit: half the marker diameter on screen. */
  readonly r: number;
  /** Hips direction on screen. */
  readonly bodyRad: number;
  /** Helmet direction on screen. */
  readonly headRad: number;
  readonly pose: FigurePose;
  /** Stride phase in cycles (one cycle = two steps); only its fraction matters. */
  readonly stride: number;
  /** 0..1 through a throw or a catch (0 wind-up, 1 follow-through); ignored by other poses. */
  readonly action: number;
  readonly uniform: Uniform;
  readonly shadow: string;
  readonly ball: string;
  readonly ballEdge: string;
  /** Jersey number painted across the back of the shoulders, upright on screen; left out when too small to read. */
  readonly number?: string;
}

/** Smallest number height painted on a figure, in pixels: a small figure gets a number this tall, never a label above. */
export const NUMBER_MIN_PX = 7;
/** Number height as a share of the body unit. */
const NUMBER_FRAC = 0.78;

/** Ink figures always carry their number on the jersey (Marlon, 2026-11-30), at every zoom. */
export function numberFits(_u: number): boolean { return true; }

const TWO_PI = 2 * Math.PI;
const SHADOW_ALPHA = 0.32;
/** Fraction of the throw window at which the ball leaves the hand (the throw event's tick). */
export const THROW_RELEASE = 0.7;

/** Distance each slot has travelled up to each stored tick, in yards: the stride clock (no time in it). */
export function strideDistances(f: FilmFrames): Float32Array {
  const n = f.slotCount, out = new Float32Array(f.tickCount * n);
  for (let t = 1; t < f.tickCount; t++) {
    for (let s = 0; s < n; s++) {
      const i = t * n + s, j = i - n;
      out[i] = out[j]! + Math.hypot(f.x[i]! - f.x[j]!, f.y[i]! - f.y[j]!);
    }
  }
  return out;
}

/** Travelled distance of `slot` at tick time `t`, interpolated like the positions (sample.ts). */
export function distanceAt(f: FilmFrames, dist: Float32Array, t: number, slot: number): number {
  const rel = Math.min(Math.max(t - f.firstTick, 0), f.tickCount - 1);
  const a = Math.floor(rel), b = Math.min(a + 1, f.tickCount - 1), k = rel - a;
  const da = dist[a * f.slotCount + slot]!, db = dist[b * f.slotCount + slot]!;
  return da + (db - da) * k;
}

function ellipse(ctx: Canvas2DLike, x: number, y: number, rx: number, ry: number): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(rx, ry);
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, TWO_PI);
  ctx.restore();
}

/** Fill the current path, then edge it in ink: the flat-fill ink look. */
function inkFill(ctx: Canvas2DLike, fill: string, ink: string, lw: number): void {
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw;
  ctx.stroke();
}

function limb(ctx: Canvas2DLike, x0: number, y0: number, x1: number, y1: number, w: number, fill: string, ink: string, lw: number): void {
  // A limb is a thick ink stroke with a thinner coloured stroke inside it.
  ctx.strokeStyle = ink;
  ctx.lineWidth = w + 2 * lw;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
  ctx.strokeStyle = fill;
  ctx.lineWidth = w;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
}

function dot(ctx: Canvas2DLike, x: number, y: number, rad: number, fill: string, ink: string, lw: number): void {
  ctx.beginPath(); ctx.arc(x, y, rad, 0, TWO_PI);
  inkFill(ctx, fill, ink, lw);
}

/**
 * Draws one player. Local frame after rotation: +x is forward (the hips' direction), +y the player's
 * right. Sizes are in body units `u` (half a marker diameter): shoulders span about 2u.
 */
export function drawFigure(ctx: Canvas2DLike, f: FigureSpec): void {
  const u = f.r, U = f.uniform;
  const lw = Math.max(1, u * 0.12);
  const phase = (f.stride % 1 + 1) % 1;
  const s = Math.sin(phase * TWO_PI);
  const moving = f.pose === 'run' || f.pose === 'sprint' || f.pose === 'backpedal' || f.pose === 'shuffle' || f.pose === 'engaged' || f.pose === 'carry' || f.pose === 'catch';
  const down = f.pose === 'down';

  // Ground shadow, never rotated, offset toward the lower right like a high sun (MB-3).
  ctx.globalAlpha = SHADOW_ALPHA;
  ctx.fillStyle = f.shadow;
  if (down) ellipse(ctx, f.x + u * 0.25, f.y + u * 0.3, u * 1.5, u * 1.1);
  else ellipse(ctx, f.x + u * 0.22, f.y + u * 0.3, u * 1.05, u * 0.95);
  ctx.fill();
  ctx.globalAlpha = 1;
  // The team ring on the ground, unrotated so facing never hides it: ink under the kit colour (MB-1). A
  // jersey that cannot reach 3:1 on the turf rings in the line colour instead (I9.1.1).
  if (!down) {
    ellipse(ctx, f.x, f.y + u * 0.12, u * 1.02, u * 0.84);
    ctx.globalAlpha = 0.85;
    ctx.strokeStyle = U.ink; ctx.lineWidth = Math.max(1.5, u * 0.14); ctx.stroke();
    ctx.strokeStyle = U.ring; ctx.lineWidth = Math.max(1, u * 0.065); ctx.stroke();
    ctx.globalAlpha = 1;
  }

  ctx.save();
  ctx.translate(f.x, f.y);
  ctx.rotate(f.bodyRad);
  if (down) { drawDown(ctx, f, u, lw); ctx.restore(); return; }

  const sprint = f.pose === 'sprint' || f.pose === 'carry';
  const reach = f.pose === 'engaged' ? 0.55 : sprint ? 1.25 : f.pose === 'backpedal' ? 0.7 : 1.0;
  // Lean: the shoulders sit ahead of the hips when driving or sprinting, behind them on a backpedal.
  const lean = (sprint ? 0.22 : f.pose === 'engaged' ? 0.3 : f.pose === 'stance' || f.pose === 'threePoint' ? 0.18 : f.pose === 'backpedal' ? -0.08 : 0.1) * u;
  // Shoulders turn against the stride (the counter-rotation of a runner).
  const twist = moving && f.pose !== 'engaged' && f.pose !== 'shuffle' ? -s * 0.16 : 0;

  // Legs: thigh and calf in the pants colour from the hips, a black cleat at the end. Drawn first so the
  // pads cover the hips; the feet reach out fore and aft with the stride.
  const legW = u * 0.34;
  for (const side of [-1, 1] as const) {
    let fx: number, fy: number;
    if (f.pose === 'shuffle') { fx = -u * 0.1; fy = side * u * (0.5 + 0.22 * s * side); }
    else if (moving) { fx = side * s * reach * u - u * 0.1; fy = side * u * 0.3; }
    else if (f.pose === 'threePoint') { fx = side === 1 ? -u * 0.75 : -u * 0.35; fy = side * u * 0.5; }
    else if (f.pose === 'throw') { fx = side === 1 ? -u * 0.6 : u * (0.55 * f.action - 0.1); fy = side * u * 0.42; }
    else { fx = side === 1 ? -u * 0.35 : -u * 0.15; fy = side * u * 0.48; }
    const hx = -u * 0.12, hy = side * u * 0.26;
    limb(ctx, hx, hy, fx, fy, legW, U.pants, U.ink, lw);
    ellipse(ctx, fx + (fx >= hx ? u * 0.1 : -u * 0.1), fy, u * 0.2, u * 0.14);
    inkFill(ctx, U.cleat, U.ink, lw * 0.6);
  }

  ctx.save();
  ctx.translate(lean, 0);
  ctx.rotate(twist);

  // Arms from the shoulder caps: swing against the legs; reach to block or catch; one hand down in a
  // three-point stance; the ball tucked high and tight on a carry.
  const armW = u * 0.28;
  for (const side of [-1, 1] as const) {
    const sx0 = 0, sy0 = side * u * 0.86;
    let hx: number, hy: number, holdsBall = false;
    switch (f.pose) {
      case 'engaged': hx = u * 0.95; hy = side * u * 0.42; break;
      case 'catch': hx = u * 1.05; hy = side * u * 0.32; break;
      case 'threePoint': hx = side === 1 ? u * 0.95 : u * 0.35; hy = side === 1 ? u * 0.45 : -u * 0.95; break;
      case 'stance': hx = u * 0.5; hy = side * u * 0.75; break;
      case 'carry':
        if (side === -1) { hx = u * 0.3; hy = -u * 0.55; holdsBall = true; }
        else { hx = s * reach * u * 0.7; hy = u * 1.15; }
        break;
      case 'throw':
        if (side === 1) {
          // The throwing arm: cocked back past the ear, then whipped over the top toward the target.
          const k = f.action;
          hx = u * (-0.9 + 2.0 * k); hy = u * (1.05 - 0.75 * k);
        } else { hx = u * 0.7; hy = -u * 0.45; }
        break;
      default: hx = -side * s * reach * u * 0.7; hy = side * u * 1.12;
    }
    limb(ctx, sx0, sy0, hx, hy, armW, U.jersey, U.ink, lw);
    dot(ctx, hx, hy, u * 0.15, U.tape, U.ink, lw * 0.6);
    if (holdsBall) drawBallShape(ctx, hx - u * 0.05, hy + u * 0.12, u * 0.3, f.ball, f.ballEdge, U.ink, lw);
  }
  if (f.pose === 'throw' && f.action < THROW_RELEASE) drawBallShape(ctx, u * (-0.9 + 2.0 * f.action) + u * 0.12, u * (1.05 - 0.75 * f.action), u * 0.28, f.ball, f.ballEdge, U.ink, lw);

  // Shoulder pads under the jersey: one wide plate, with period stripes across the sleeve ends.
  ellipse(ctx, 0, 0, u * 0.5, u * 0.98);
  inkFill(ctx, U.jersey, U.ink, lw);
  ctx.strokeStyle = U.stripe;
  ctx.lineWidth = Math.max(1, u * 0.09);
  for (const side of [-1, 1] as const) {
    ctx.beginPath(); ctx.moveTo(-u * 0.24, side * u * 0.74); ctx.lineTo(u * 0.24, side * u * 0.74); ctx.stroke();
  }

  // Helmet: turned by the gaze, not the hips. Shell, a centre stripe front to back, and the facemask bars.
  ctx.save();
  ctx.translate(f.number && numberFits(u) ? u * 0.2 : u * 0.06, 0);
  ctx.rotate(f.headRad - f.bodyRad - twist);
  ellipse(ctx, 0, 0, u * 0.44, u * 0.4);
  inkFill(ctx, U.helmet, U.ink, lw);
  ctx.strokeStyle = U.stripe;
  ctx.lineWidth = Math.max(1, u * 0.12);
  ctx.beginPath(); ctx.moveTo(-u * 0.4, 0); ctx.lineTo(u * 0.3, 0); ctx.stroke();
  ctx.strokeStyle = U.ink;
  ctx.lineWidth = Math.max(1.5, u * 0.14);
  ctx.beginPath(); ctx.arc(u * 0.12, 0, u * 0.4, -0.85, 0.85); ctx.stroke();
  ctx.strokeStyle = U.mask;
  ctx.lineWidth = Math.max(1, u * 0.07);
  ctx.beginPath(); ctx.arc(u * 0.12, 0, u * 0.4, -0.85, 0.85); ctx.stroke();
  ctx.restore();

  // The number across the back of the shoulders, over everything and upright on screen so it reads at any
  // facing (the period's shoulder numbers were there for the overhead camera). An ink drop keeps it legible.
  if (f.number && numberFits(u)) {
    const px = Math.max(NUMBER_MIN_PX, Math.round(u * NUMBER_FRAC));
    ctx.save();
    ctx.translate(-u * 0.3, 0);
    ctx.rotate(-(f.bodyRad + twist));
    ctx.font = `bold ${px}px "Barlow Condensed", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = U.ink;
    ctx.fillText(f.number, 1, 1);
    ctx.fillStyle = U.number;
    ctx.fillText(f.number, 0, 0);
    ctx.restore();
  }

  ctx.restore();
  ctx.restore();
}

/** A player on the ground: stretched along the hips' direction, arms out, until the next snap. */
function drawDown(ctx: Canvas2DLike, f: FigureSpec, u: number, lw: number): void {
  const U = f.uniform;
  for (const side of [-1, 1] as const) {
    limb(ctx, -u * 0.5, side * u * 0.25, -u * 1.45, side * u * 0.42, u * 0.36, U.pants, U.ink, lw);
    dot(ctx, -u * 1.55, side * u * 0.44, u * 0.17, U.cleat, U.ink, lw * 0.6);
    limb(ctx, u * 0.1, side * u * 0.6, u * 0.75, side * u * 1.05, u * 0.3, U.jersey, U.ink, lw);
    dot(ctx, u * 0.78, side * u * 1.08, u * 0.16, U.tape, U.ink, lw * 0.6);
  }
  ellipse(ctx, -u * 0.05, 0, u * 0.62, u * 0.78);
  inkFill(ctx, U.jersey, U.ink, lw);
  ellipse(ctx, u * 0.72, 0, u * 0.46, u * 0.42);
  inkFill(ctx, U.helmet, U.ink, lw);
  ctx.strokeStyle = U.stripe;
  ctx.lineWidth = Math.max(1, u * 0.12);
  ctx.beginPath(); ctx.moveTo(u * 0.32, 0); ctx.lineTo(u * 1.1, 0); ctx.stroke();
}

function drawBallShape(ctx: Canvas2DLike, x: number, y: number, len: number, fill: string, edge: string, ink: string, lw: number): void {
  ellipse(ctx, x, y, len, len * 0.62);
  inkFill(ctx, fill, ink, lw * 0.7);
  ctx.strokeStyle = edge;
  ctx.lineWidth = Math.max(0.75, len * 0.12);
  ctx.beginPath(); ctx.moveTo(x - len * 0.35, y); ctx.lineTo(x + len * 0.35, y); ctx.stroke();
}

/** Officials from above: striped shirt, cap, no facing in the record so the figure squares to the screen. */
export function drawOfficialFigure(ctx: Canvas2DLike, x: number, y: number, u: number, light: string, dark: string, shadow: string): void {
  const lw = Math.max(1, u * 0.12);
  ctx.globalAlpha = SHADOW_ALPHA; ctx.fillStyle = shadow;
  ellipse(ctx, x + u * 0.15, y + u * 0.22, u * 0.85, u * 0.75); ctx.fill();
  ctx.globalAlpha = 1;
  ellipse(ctx, x, y, u * 0.8, u * 0.55);
  inkFill(ctx, light, dark, lw);
  ctx.fillStyle = dark;
  for (const k of [-0.45, 0, 0.45]) ctx.fillRect(x + k * u - u * 0.08, y - u * 0.5, u * 0.16, u);
  ctx.beginPath(); ctx.arc(x, y, u * 0.34, 0, TWO_PI);
  inkFill(ctx, light, dark, lw);
}
