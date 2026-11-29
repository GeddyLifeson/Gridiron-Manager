// The engine's own last-down chances, the adviser's truth view (engine-chances.ts). Teams are PLACEHOLDERS.
import { describe, it, expect } from 'vitest';
import { ball, contest, field } from '@gm/engine-core';
import { environment } from '@gm/engine-game';
import { season } from '@gm/world';
import type { GameInput, GameSituation, SimTeam } from '@gm/schema';
import { leagueChances } from '../../src/commands/game-calling/chances.ts';
import { ENGINE_CHANCES } from '../../src/commands/game-calling/engine-chances-table.ts';
import { engineChances, engineConvert, enginePuntEnd, placeKickChance, tableFor } from '../../src/commands/game-calling/engine-chances.ts';

const core = season.createRealGameCore('pro_2026', { resolver: 'tick' });
const geometry = field.fieldGeometry(core.rules);
const input = core.input(0, '0123456789abcdef');
const book = leagueChances(core.rules);

function situation(over: Partial<GameSituation> = {}): GameSituation {
  return {
    gameId: 1, playNumber: 40, driveNumber: 8, playKind: 'scrimmage', period: 2, overtime: false, clockTenths: 4000, clockStatus: 'stopped_start_on_snap',
    playClockAtSnapTenths: 100, offense: 0, attackDir: 1, down: 4, distanceYd: 3, goalToGo: false, ballX: geometry.goalLineEastX - 20, ballY: geometry.centreY,
    lineToGainX: geometry.goalLineEastX - 17, score: [10, 10], timeoutsLeft: [3, 3], insideTwoMinute: false, untimedDown: false, ...over,
  };
}

/** The input with the side-0 kicker's place-kick grades set to `iss`. */
function withKicker(iss: number): GameInput {
  const t = input.teams[0];
  const k = t.depth['kick']![10]!;
  const team: SimTeam = { ...t, players: t.players.map((p) => (p.playerId === k ? { ...p, attributes: { ...p.attributes, accuracy_place_kick: iss, leg_strength_place_kick: iss } } : p)) };
  return { ...input, teams: [team, input.teams[1]] };
}

const ctx = (inp: GameInput = input) => ({ input: inp, side: 0 as const, rules: core.rules, params: core.params, geometry });

describe('engine chances (the truth view)', () => {
  it('has a measured table for each level and resolver it serves', () => {
    for (const k of ['pro:tick', 'pro:reference', 'college:tick', 'college:reference']) {
      const t = ENGINE_CHANCES[k]!;
      expect(t, k).toBeDefined();
      expect(t.games).toBeGreaterThanOrEqual(1000);
      expect(t.fourth.length).toBe(t.toGoBands.length);
      // Conversion falls with distance on third downs, where every band has thousands of snaps.
      for (let i = 1; i < t.third.length; i++) expect(t.third[i]![0], `${k} third band ${i}`).toBeLessThan(t.third[i - 1]![0]);
    }
  });

  it('reads the fourth-down band, falling back to third downs when the band is thin', () => {
    const t = tableFor(core.rules, 'tick');
    expect(engineConvert(t, 1)).toBe(t.fourth[0]![1] >= 100 ? t.fourth[0]![0] : t.third[0]![0]);
    const thin = { ...t, fourth: t.fourth.map(([s]) => [s, 3] as const) };
    expect(engineConvert(thin, 9)).toBe(t.third[5]![0]);
    expect(engineConvert(t, 0.3)).toBe(engineConvert(t, 1));
  });

  it('places punts between the measured band centres', () => {
    const t = tableFor(core.rules, 'reference');
    expect(enginePuntEnd(t, 30)).toBe(t.puntEnd[0]![0]);
    const mid = enginePuntEnd(t, 60);
    expect(mid).toBeGreaterThan(t.puntEnd[1]![0]);
    expect(mid).toBeLessThan(t.puntEnd[2]![0]);
  });

  it('prices a field goal with the engine kick model and this game\'s kicker', () => {
    const s = situation();
    const ytg = 20;
    const p = ball.ballParams(core.params);
    const z = contest.issToZ(input.teams[0].players[0]!.attributes['accuracy_place_kick']!);
    // Placeholder teams: every grade at the same level, so each z is the same; a tied game in the second quarter.
    const direct = ball.estimateMakeChance({
      geometry, environment: input.environment, holdX: geometry.goalLineEastX - 27, holdY: s.ballY, attackDir: 1, zLeg: z, zAccuracy: z, zComposure: z,
      pressure: environment.pressureOfMoment({ period: 2, clockTenths: 4000, down: null, goalToGo: false, score: [10, 10] }, input.environment.noiseBase, core.rules, core.params),
    }, { zSnap: z, zHold: z, hurried: false }, p);
    expect(placeKickChance(ctx(), s, ytg)).toBeCloseTo(direct, 12);
    expect(placeKickChance(ctx(withKicker(80)), s, 40)).toBeGreaterThan(placeKickChance(ctx(withKicker(30)), s, 40));
    expect(placeKickChance(ctx(), s, 45)).toBeLessThan(placeKickChance(ctx(), s, 15));
  });

  it('is the truth: tick field goals follow the kicker, the book does not', () => {
    const s = situation();
    const strong = engineChances({ ...ctx(withKicker(85)), resolver: 'tick', book }, s);
    const weak = engineChances({ ...ctx(withKicker(25)), resolver: 'tick', book }, s);
    expect(strong.fieldGoal(35)).toBeGreaterThan(weak.fieldGoal(35));
    expect(strong.convert(4, 40)).toBe(weak.convert(4, 40)); // no matchup in conversion yet
    const ref = engineChances({ ...ctx(), resolver: 'reference', book }, s);
    const t = tableFor(core.rules, 'reference');
    expect(ref.fieldGoal(20)).toBe(t.fieldGoal[1]![0]); // line 20 plus 17: a 37 yd kick, band 30 to 39
    expect(ref.kickTry).toBe(t.kickTry[0]);
    expect(ref.missedFieldGoalSpot(20)).toBe(book.missedFieldGoalSpot(20));
    expect(ref.punt(20)).toBeNull(); // nets under 15
  });
});
