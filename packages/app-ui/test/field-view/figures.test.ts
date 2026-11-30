// Ink figures (visual overhaul part 2, MA-101): poses come from the film record only, the stride moves with
// the recorded distance, the kits dress the period way, and the marker shapes stay the fallback.
import { describe, it, expect } from 'vitest';
import { FieldRenderer, fieldPalette, resolveTeamColours, decodeTrajectory, contrastRatio, param } from '../../src/field-view/index.ts';
import { strideDistances, distanceAt, kitsFor, drawFigure, uniformFor, type FigurePose } from '../../src/field-view/figures.ts';
import { fixturePlay, PRO, RecordingContext } from './fixtures.ts';

const pal = fieldPalette('classic');
const teams = { home: { primary: '#1f3352', alternate: '#f0a830' }, away: { primary: '#ef7559', alternate: '#8fb4e8' } };
const colours = resolveTeamColours(teams.home, teams.away, { palette: pal });
const make = (figures: 'ink' | 'markers', zoom: 'tight' | 'wide' | 'full' = 'tight') =>
  new FieldRenderer(fixturePlay(), PRO, { mode: 'film', orientation: 'offenseUp', zoom, userSide: 0, colours, palette: pal, figures, teams });

describe('ink figures', () => {
  it('draw only when asked, and markers remain the default', () => {
    const ctx = new RecordingContext();
    const a = new FieldRenderer(fixturePlay(), PRO, { mode: 'film', orientation: 'offenseUp', zoom: 'tight', userSide: 0, colours, palette: pal });
    a.resize(960, 600); a.draw(ctx);
    expect(a.figuresShown()).toBe(false);
    const b = make('ink'); b.resize(960, 600); b.draw(ctx);
    expect(b.figuresShown()).toBe(true);
  });

  it('keep a readable size in a tiny view instead of shrinking to specks', () => {
    const r = make('ink', 'full');
    r.resize(160, 100); r.draw(new RecordingContext());
    expect(r.markerPx() * param('figureScale')).toBeLessThan(2 * param('figureMinUnitPx'));
    expect(r.figuresShown()).toBe(true);
  });

  it('take their poses from the record: stance, three-point linemen, backpedal, throw, catch, carry, down', () => {
    const r = make('ink'); r.resize(960, 600);
    const at = (t: number, slot: number): FigurePose => { r.update(t, 0); return r.poseOf(slot); };
    expect(at(-5, 0)).toBe('threePoint'); // centre before the snap
    expect(at(-5, 7)).toBe('stance'); // running back
    expect(at(-5, 11)).toBe('threePoint'); // defensive end
    expect(at(3, 0)).toBe('engaged');
    expect(at(4, 5)).toBe('carry'); // quarterback dropping with the ball
    expect(at(14, 5)).toBe('throw'); // inside the throw window before the event at tick 15
    expect(at(24.5, 9)).toBe('catch');
    expect(at(28, 9)).toBe('carry');
    expect(at(35, 9)).toBe('down');
  });

  it('move the legs only as far as the record moved the player', () => {
    const f = decodeTrajectory(fixturePlay().trajectory);
    const d = strideDistances(f);
    // The centre moves 0.9 yd in three ticks and then holds: its stride clock stops with it.
    expect(distanceAt(f, d, 3, 0)).toBeCloseTo(0.9, 5);
    expect(distanceAt(f, d, 20, 0)).toBeCloseTo(distanceAt(f, d, 3, 0), 9);
    expect(distanceAt(f, d, 1.5, 0)).toBeCloseTo(0.45, 5);
    // A lineman standing still before the snap has travelled nothing.
    expect(distanceAt(f, d, -1, 2)).toBe(0);
  });

  it('dress the visitors in road whites with their colour as trim when the two primaries do not read apart', () => {
    const [home, away] = kitsFor({ primary: '#8fb4e8', alternate: '#ef7559' }, { primary: '#ef7559', alternate: '#8fb4e8' }, pal, 3);
    expect(contrastRatio(home.jersey, away.jersey)).toBeGreaterThanOrEqual(3);
    expect(away.helmet).toBe('#ef7559');
    const [h2, a2] = kitsFor(teams.home, { primary: '#f4f0e0', alternate: '#000000' }, pal, 3);
    expect(h2.jersey).toBe('#1f3352');
    expect(a2.jersey).toBe('#f4f0e0');
  });

  it('ring a jersey that fails on the turf in the line colour (I9.1.1)', () => {
    const dark = uniformFor('#1f3352', '#1f3352', pal, 3);
    expect(dark.ring).toBe(pal.lines);
    const light = uniformFor(pal.lines, '#ef7559', pal, 3);
    expect(light.ring).toBe(pal.lines);
  });

  it('draw every pose without throwing, and use no colour outside the kit and palette', () => {
    const kit = uniformFor('#1f3352', '#1f3352', pal, 3);
    const allowed = new Set([...Object.values(kit), pal.shadow, pal.ball, pal.ballEdge]);
    const ctx = new RecordingContext();
    for (const pose of ['stance', 'threePoint', 'run', 'sprint', 'backpedal', 'shuffle', 'engaged', 'down', 'carry', 'throw', 'catch'] as const) {
      drawFigure(ctx, { x: 50, y: 50, r: 10, bodyRad: 0.3, headRad: 0.1, pose, stride: 0.3, action: 0.4, uniform: kit, shadow: pal.shadow, ball: pal.ball, ballEdge: pal.ballEdge });
    }
    expect(ctx.fills.length).toBeGreaterThan(0);
    for (const c of ctx.fills) expect(allowed.has(c), c).toBe(true);
  });
});
