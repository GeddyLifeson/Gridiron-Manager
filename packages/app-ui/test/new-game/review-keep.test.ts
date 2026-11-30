// The review of a played past (X10.3.2; Marlon 2026-11-30: a past that failed its checks twice could still be
// kept without a word). A failed past puts the rerun first, lists what failed, and keeps only after a deliberate tick.
import { describe, expect, it } from 'vitest';
import { hasNewGameText, nt, reviewKeep } from '../../src/screens/new-game/index.ts';

describe('keeping a reviewed past', () => {
  it('keeps a past that passed its checks straight away', () => {
    expect(reviewKeep(false, false)).toEqual({ canKeep: true, rerunFirst: false });
  });
  it('will not keep a past that failed twice until the player ticks that he read what failed, and offers the rerun first', () => {
    expect(reviewKeep(true, false)).toEqual({ canKeep: false, rerunFirst: true });
    expect(reviewKeep(true, true)).toEqual({ canKeep: true, rerunFirst: true });
  });
  it('has the words for it, with no slot left unfilled', () => {
    for (const k of ['review.failed', 'review.keepAnyway', 'review.rerun', 'review.keep']) expect(hasNewGameText(k)).toBe(true);
    expect(nt('review.failed', { failures: 'x' })).not.toMatch(/\{\w+\}/);
    expect(nt('review.keepAnyway')).not.toMatch(/\{\w+\}/);
  });
});
