// S5.2.2 rule 2 (MA-92): a sideline correction rides on the player into the play and changes the chance of the same
// failure (tick/repeat.ts). Without one, nothing moves: the same bytes as before.
import { describe, expect, it } from 'vitest';
import { eventsOf, type PlayInput, type RepeatScale, type SlotInfo } from '@gm/schema';
import { canonicalBytes } from '../../src/canonical.ts';
import { createTickResolver } from '../../src/tick-resolver/index.ts';
import { repeatChance, repeatHesitancy, repeatKeep, repeatTouches } from '../../src/tick/repeat.ts';
import type { TackleInputs } from '../../src/contest/index.ts';
import { contestStream, contests } from '../contest/helpers.ts';
import { CONTENT, playInput } from './support.ts';

const slot = (repeat?: RepeatScale[]): SlotInfo => ({ slot: 0, playerId: 1, side: 0, role: 'LT', player: {} as never, movement: {} as never, ...(repeat ? { repeat } : {}) });

describe('repeat chances (career seats failureChance in the engine)', () => {
  it('leaves a chance untouched, the same number, without a correction that applies', () => {
    expect(repeatChance(slot(), 'lost_passBlock', 0.3)).toBe(0.3);
    expect(repeatChance(slot([{ kind: 'mental_knowledge', factor: 0.5, add: 0 }]), 'lost_passBlock', 0.3)).toBe(0.3);
    expect(repeatTouches(slot([{ kind: 'mental_knowledge', factor: 0.5, add: 0 }]), 'lost_passBlock')).toBe(false);
  });
  it('scales the named failure and adds a hesitant man\'s add to every failure', () => {
    const s = slot([{ kind: 'lost_passBlock', factor: 0.5, add: 0 }, { kind: 'foul_dpi', factor: 1, add: 0.02 }]);
    expect(repeatChance(s, 'lost_passBlock', 0.4)).toBeCloseTo(0.22, 12);
    expect(repeatChance(s, 'foul_dpi', 0.01)).toBeCloseTo(0.03, 12);
    expect(repeatChance(s, 'mental_discipline', 0.05)).toBeCloseTo(0.07, 12);
    expect(repeatKeep(s, 'lost_passBlock')).toBe(0.5);
    expect(repeatHesitancy(s)).toBeCloseTo(0.02, 12);
  });
  it('never gives a chance of exactly 0 or 1 (J6.1.3)', () => {
    const p = repeatChance(slot([{ kind: 'lost_runBlock', factor: 0, add: 0 }]), 'lost_runBlock', 0.5);
    expect(p).toBeGreaterThan(0);
    expect(p).toBeLessThan(0.01);
  });
});

describe('a corrected tackler misses less', () => {
  const tk: TackleInputs = { dz: -1, angleQuality: 1, lunging: false, momentumRatio: 1, tacklers: 1, roomToCut: 1, moveWon: false, stripAttempt: false, zContactBalance: 0, type: 'headOn' };
  const N = 4000;
  const failRate = (failScale?: TackleInputs['failScale']) => {
    let f = 0;
    for (let i = 0; i < N; i++) if (contests.tackle.resolveTackle({ ...tk, ...(failScale ? { failScale } : {}) }, contestStream(i, 'tackle')).outcome !== 'made') f++;
    return f / N;
  };
  it('a factor of 1 is the plain tackle, draw for draw', () => {
    for (let i = 0; i < 200; i++) {
      const a = contests.tackle.resolveTackle(tk, contestStream(i, 'tackle')), b = contests.tackle.resolveTackle({ ...tk, failScale: (_o, p) => p }, contestStream(i, 'tackle'));
      expect(b.outcome).toBe(a.outcome);
    }
  });
  it('halving both failures halves the failure rate', () => {
    const plain = failRate(), half = failRate((_o, p) => p / 2);
    expect(half).toBeGreaterThan(plain / 2 - 0.03);
    expect(half).toBeLessThan(plain / 2 + 0.03);
  });
});

describe('corrections in a live play (tick resolver)', () => {
  const resolver = createTickResolver({ content: CONTENT });
  const hex = (i: PlayInput) => Buffer.from(canonicalBytes(resolver.simulatePlay(i).truth)).toString('hex');
  /** The five pass blockers (ids 100 to 104) carry `repeat`. */
  const withLine = (i: PlayInput, repeat: RepeatScale[]): PlayInput => ({
    ...i, calls: { ...i.calls, snapping: { ...i.calls.snapping, players: i.calls.snapping.players.map((p) => (p.playerId <= 104 ? { ...p, repeat } : p)) } } as PlayInput['calls'],
  });
  it('a correction for a failure that cannot happen changes nothing, byte for byte', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const base = playInput({ seed });
      expect(hex(withLine(base, [{ kind: 'lost_nothing', factor: 0.25, add: 0 }]))).toBe(hex(base));
    }
  });
  it('blockers corrected for losing pass blocks lose fewer of them', () => {
    let plain = 0, corrected = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const base = playInput({ seed });
      plain += eventsOf(resolver.simulatePlay(base).truth, 'contest').filter((e) => e.loserId <= 104).length;
      corrected += eventsOf(resolver.simulatePlay(withLine(base, [{ kind: 'lost_passBlock', factor: 0.25, add: 0 }])).truth, 'contest').filter((e) => e.loserId <= 104).length;
    }
    expect(plain).toBeGreaterThan(10);
    expect(corrected).toBeLessThan(plain * 0.6);
  });
  it('a hesitant blocker (wrong correction) loses more of them', () => {
    let plain = 0, hesitant = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const base = playInput({ seed });
      plain += eventsOf(resolver.simulatePlay(base).truth, 'contest').filter((e) => e.loserId <= 104).length;
      hesitant += eventsOf(resolver.simulatePlay(withLine(base, [{ kind: 'foul_opi', factor: 1, add: 0.3 }])).truth, 'contest').filter((e) => e.loserId <= 104).length;
    }
    expect(hesitant).toBeGreaterThan(plain);
  });
});
