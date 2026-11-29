// S5.2.2 rule 2 (MA-92): a sideline correction rides on the player into the play and changes the chance of the same
// failure (tick/repeat.ts). Without one, nothing moves: the same bytes as before.
import { describe, expect, it } from 'vitest';
import { eventsOf, type PlayInput, type RepeatScale, type SlotInfo } from '@gm/schema';
import { canonicalBytes } from '../../src/canonical.ts';
import { createTickResolver } from '../../src/tick-resolver/index.ts';
import { REPEAT_ALL, repeatChance, repeatOdds, repeatTouches } from '../../src/tick/repeat.ts';
import type { TackleInputs } from '../../src/contest/index.ts';
import { contestStream, contests } from '../contest/helpers.ts';
import { CONTENT, playInput } from './support.ts';

const slot = (repeat?: RepeatScale[]): SlotInfo => ({ slot: 0, playerId: 1, side: 0, role: 'LT', player: {} as never, movement: {} as never, ...(repeat ? { repeat } : {}) });

describe('repeat chances (career seats failureChance in the engine)', () => {
  it('leaves a chance untouched, the same number, without a correction that applies', () => {
    expect(repeatChance(slot(), 'lost_passBlock', 0.3)).toBe(0.3);
    expect(repeatChance(slot([{ kind: 'mental_knowledge', factor: 0.5 }]), 'lost_passBlock', 0.3)).toBe(0.3);
    expect(repeatTouches(slot([{ kind: 'mental_knowledge', factor: 0.5 }]), 'lost_passBlock')).toBe(false);
  });
  it('scales the odds of the named failure (MA-95) and a hesitant man\'s odds of every failure (MA-96)', () => {
    const s = slot([{ kind: 'lost_passBlock', factor: 0.5 }, { kind: REPEAT_ALL, factor: 1.5 }]);
    expect(repeatChance(s, 'lost_passBlock', 0.4)).toBeCloseTo(1 / 3, 12); // odds 2/3 x 0.5 x 1.5 = 1/2 -> 1/3
    expect(repeatChance(slot([{ kind: 'mental_knowledge', factor: 0.5 }]), 'mental_knowledge', 0.01)).toBeCloseTo(0.01 * 0.5 / 0.995, 12);
    expect(repeatChance(s, 'foul_dpi', 0.2)).toBeCloseTo(0.25 * 1.5 / (1 + 0.25 * 1.5), 12); // odds 1/4 x 1.5
    expect(repeatOdds(s, 'lost_passBlock')).toBeCloseTo(0.75, 12);
    expect(repeatOdds(s, 'mental_discipline')).toBe(1.5);
    expect(repeatTouches(slot([{ kind: 'foul_dpi', factor: 1 }]), 'foul_dpi')).toBe(false);
  });
  it('never gives a chance of exactly 0 or 1 (J6.1.3)', () => {
    const p = repeatChance(slot([{ kind: 'lost_runBlock', factor: 0 }]), 'lost_runBlock', 0.5);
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
  /** The five pass blockers (ids 100 to 104) carry `repeat` (PlayInput.repeat, by player id). */
  const withLine = (i: PlayInput, repeat: RepeatScale[]): PlayInput => ({ ...i, repeat: Object.fromEntries([100, 101, 102, 103, 104].map((id) => [String(id), repeat])) });
  it('a correction for a failure that cannot happen changes nothing, byte for byte', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const base = playInput({ seed });
      expect(hex(withLine(base, [{ kind: 'lost_nothing', factor: 0.25 }]))).toBe(hex(base));
    }
  });
  it('blockers corrected for losing pass blocks lose fewer of them', () => {
    let plain = 0, corrected = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const base = playInput({ seed });
      plain += eventsOf(resolver.simulatePlay(base).truth, 'contest').filter((e) => e.loserId <= 104).length;
      corrected += eventsOf(resolver.simulatePlay(withLine(base, [{ kind: 'lost_passBlock', factor: 0.25 }])).truth, 'contest').filter((e) => e.loserId <= 104).length;
    }
    expect(plain).toBeGreaterThan(10);
    expect(corrected).toBeLessThan(plain * 0.6);
  });
  it('pre-snap: a hesitant line false-starts and misaligns more; a false-start correction cuts false starts', () => {
    const count = (repeat: RepeatScale[] | null, pred: (e: { type: string; foulId?: string; form?: string; playerId?: number | null }) => boolean) => {
      let n = 0;
      for (let seed = 1; seed <= 300; seed++) {
        const base = playInput({ seed });
        const r = resolver.simulatePlay(repeat ? withLine(base, repeat) : base);
        n += r.truth.events.filter((e) => pred(e as never)).length;
      }
      return n;
    };
    const fs = (e: { type: string; foulId?: string; playerId?: number | null }) => e.type === 'foul_committed' && e.foulId === 'false_start' && (e.playerId ?? 999) <= 104;
    const plain = count(null, fs);
    expect(count([{ kind: REPEAT_ALL, factor: 3 }], fs)).toBeGreaterThan(plain);
    expect(count([{ kind: 'foul_false_start', factor: 0.01 }], fs)).toBeLessThanOrEqual(plain);
    const al = (e: { type: string; form?: string; playerId?: number | null }) => e.type === 'mental_error' && (e.form ?? '').startsWith('alignment') && (e.playerId ?? 999) <= 104;
    expect(count([{ kind: REPEAT_ALL, factor: 5 }], al)).toBeGreaterThan(count(null, al));
  });
  it('a hesitant blocker (wrong correction) loses a larger share of his blocks', () => {
    // A share, not a count: hesitancy also brings pre-snap fouls that end plays before any block.
    const share = (repeat: RepeatScale[] | null) => {
      let lost = 0, all = 0;
      for (let seed = 1; seed <= 150; seed++) {
        const base = playInput({ seed });
        for (const e of eventsOf(resolver.simulatePlay(repeat ? withLine(base, repeat) : base).truth, 'contest')) {
          if (e.loserId <= 104) { lost++; all++; } else if (e.winnerId <= 104) all++;
        }
      }
      return lost / all;
    };
    const plain = share(null);
    expect(share([{ kind: REPEAT_ALL, factor: 3 }])).toBeGreaterThan(plain);
    // MA-96 in the block walk: odds above 1 on the loss itself add losses the walk did not reach.
    expect(share([{ kind: 'lost_passBlock', factor: 3 }])).toBeGreaterThan(plain);
  });
});
