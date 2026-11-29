// S5.2.2: the host's sideline corrections reach the resolver as PlayInput.repeat, read at each snap, and only when
// there are some (FlowOptions.repeat). Never on a call or a decision.
import { describe, expect, it } from 'vitest';
import type { Contract } from '@gm/engine-core';
import * as flow from '../../src/flow/index.ts';
import { fakeGame } from './fakes.ts';

describe('corrections reach the resolver (FlowOptions.repeat)', () => {
  const seen = (repeat?: flow.FlowOptions['repeat']) => {
    const game = fakeGame({ seed: 3 });
    const inputs: Contract.PlayInput[] = [];
    const resolver = game.deps.resolver;
    const deps = { ...game.deps, resolver: { ...resolver, simulatePlay: (i: Contract.PlayInput) => { inputs.push(i); return resolver.simulatePlay(i); } } };
    flow.advance(flow.newGame(game.input, deps), game.input, deps, repeat ? { repeat } : {});
    return inputs;
  };
  it('passes nothing without corrections, so the play input is as before', () => {
    const plain = seen(), empty = seen(() => ({}));
    expect(plain.length).toBeGreaterThan(0);
    expect(plain.every((i) => !('repeat' in i))).toBe(true);
    expect(empty.every((i) => !('repeat' in i))).toBe(true);
  });
  it('passes the corrections in force with every play, keyed by player id', () => {
    const m = { '101': [{ kind: 'lost_passBlock', factor: 0.5, add: 0 }] };
    const ins = seen(() => m);
    expect(ins.length).toBeGreaterThan(0);
    expect(ins.every((i) => i.repeat === m)).toBe(true);
    expect(ins.every((i) => !JSON.stringify(i.calls).includes('repeat'))).toBe(true);
  });
});
