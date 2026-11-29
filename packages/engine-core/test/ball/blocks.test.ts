// J9.4.3 kick blocks: the launch angle by distance and one rusher's chance.
import { describe, expect, it } from 'vitest';
import { paramTableFromFiles } from '../../src/tick/index.ts';
import * as ball from '../../src/ball/index.ts';

const p = ball.ballParams(paramTableFromFiles([ball.PARAMS]));

describe('J9.4.3 kick blocks', () => {
  it('a short kick goes up steeper than a long one, inside the min and max angles', () => {
    const at = (d: number) => ball.placeKickLaunchDeg(d, p);
    expect(at(p['fg.launchRefYd']!)).toBeCloseTo(p['fg.launchDeg']!, 9);
    expect(at(25)).toBeGreaterThan(at(45));
    expect(at(5)).toBe(p['fg.launchMaxDeg']);
    expect(at(90)).toBe(p['fg.launchMinDeg']);
  });

  it('the ball is higher at the line on a steeper kick', () => {
    const h = (deg: number) => { const r = deg * Math.PI / 180, v = 25; return ball.kickHeightAtYd(0, v * Math.cos(r), v * Math.sin(r), 5); };
    expect(h(42)).toBeGreaterThan(h(32));
    expect(ball.kickHeightAtYd(1, 0, 10, 5)).toBe(1);
  });

  it('a rusher under the ball is far likelier to block it than one the ball clears or passes wide of', () => {
    const under = ball.rusherBlockChance(-0.5, 0, p['block.b0']!, p);
    const clears = ball.rusherBlockChance(1, 0, p['block.b0']!, p);
    const wide = ball.rusherBlockChance(-0.5, 1, p['block.b0']!, p);
    expect(under).toBeGreaterThan(10 * clears);
    expect(under).toBeGreaterThan(wide);
    expect(ball.rusherBlockChance(-0.5, -2, p['block.b0']!, p)).toBe(under);
  });
});
