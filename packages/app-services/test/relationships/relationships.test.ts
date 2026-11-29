import { describe, expect, it } from 'vitest';
import { seedFromHex } from '@gm/engine-core';
import type { loop } from '@gm/world';
import { RELATIONSHIPS_KEY, recordGameJudgments, recordOf, respectOf, trueEdge, type GameJudgments, type SeenCall } from '../../src/relationships/index.ts';

const world = (): loop.LiveWorld => ({ seed: seedFromHex('0011223344556677'), systemState: new Map() }) as unknown as loop.LiveWorld;
const COACH = 1;
const DATE = { season: 2026, phase: 'regular_season', week: 5, day: 0 } as unknown as GameJudgments['date'];

const truth = (go: number, punt: number) => ({ kind: 'game_management' as const, best: go > punt ? 'go' : 'punt', cost: 0, options: [
  { optionId: 'go', value: go, low: go, high: go, sparse: false }, { optionId: 'punt', value: punt, low: punt, high: punt, sparse: false },
] });
const call = (id: string, chosen: string, go: number, punt: number, result: SeenCall['result']): SeenCall => ({ decisionId: id, chosen, truth: truth(go, punt), result });
const game = (calls: SeenCall[], gameId = 7): GameJudgments => ({
  gameId, coachId: COACH, season: 2026, date: DATE, calls,
  witnesses: [
    { personId: 20, knowledge: 0.9, facets: {}, coachRegard: 0.5 },
    { personId: 21, knowledge: 0.2, facets: {}, coachRegard: 0.5 },
    { personId: COACH, knowledge: 1, facets: {}, coachRegard: 0.5 },
  ],
});

describe('relationship records from game decisions (head-coach-nuance item 5 wiring)', () => {
  it('true edge is the chosen value minus the best other option', () => {
    expect(trueEdge(truth(0.55, 0.5), 'go')).toBeCloseTo(0.05, 12);
    expect(trueEdge(truth(0.55, 0.5), 'punt')).toBeCloseTo(-0.05, 12);
    expect(trueEdge(null, 'go')).toBeNull();
    expect(trueEdge({ kind: 'play_call', hindsight: 0, engineForesight: 0 }, 'go')).toBeNull();
  });
  it('good calls that fail still earn a knowing witness\'s respect; the coach keeps no record of himself', () => {
    const w = world();
    const good = Array.from({ length: 8 }, (_, i) => call(`g${i}`, 'go', 0.6, 0.5, 'failed'));
    expect(recordGameJudgments(w, game(good))).toBe(16);
    expect(recordOf(w, COACH, COACH)).toBeNull();
    const knowing = recordOf(w, 20, COACH)!;
    const start = recordOf(world(), 20, COACH);
    expect(start).toBeNull();
    expect(knowing.respect).toBeGreaterThan(respectOf(w, 21, COACH)!);
    expect(knowing.memories.length).toBeGreaterThan(0);
  });
  it('the same game gives the same records, and records carry over between games', () => {
    const a = world(), b = world();
    const calls = [call('x', 'punt', 0.6, 0.5, 'worked'), call('y', 'go', 0.52, 0.5, 'unclear')];
    recordGameJudgments(a, game(calls)); recordGameJudgments(b, game(calls));
    expect(a.systemState.get(RELATIONSHIPS_KEY)).toEqual(b.systemState.get(RELATIONSHIPS_KEY));
    const after1 = respectOf(a, 20, COACH)!;
    recordGameJudgments(a, game([call('z', 'punt', 0.7, 0.4, 'failed')], 8));
    expect(respectOf(a, 20, COACH)!).toBeLessThan(after1);
  });
  it('no record means no respect value, so uptake and objections keep their neutral default', () => {
    expect(respectOf(world(), 20, COACH)).toBeUndefined();
  });
});
