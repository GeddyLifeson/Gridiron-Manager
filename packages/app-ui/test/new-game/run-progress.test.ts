// The "Playing the past" screen (Marlon 2026-11-30: the timer was wrong and the bar never filled): time left from
// the pace once a little is done, the pre-run estimate before that, and a duration that names seconds under 10 minutes.
import { describe, expect, it } from 'vitest';
import { timeLeft } from '../../src/screens/new-game/index.ts';
import { duration } from '../../src/screens/new-game/text.ts';

describe('history run time left', () => {
  it('uses the estimate before any progress, less the time spent', () => {
    expect(timeLeft(5, 0, 60)).toBe(55);
    expect(timeLeft(90, 0, 60)).toBe(0);
    expect(timeLeft(5, 0, null)).toBeNull();
  });
  it('uses the pace once 2 percent is done or 10 seconds have passed', () => {
    expect(timeLeft(30, 0.25, 60)).toBeCloseTo(90);
    expect(timeLeft(12, 0.01, 60)).toBeCloseTo(1188);
    expect(timeLeft(3, 0.01, 60)).toBe(57);
  });
  it('is null once the run is done', () => {
    expect(timeLeft(70, 1, 60)).toBeNull();
  });
});

describe('duration', () => {
  it('shows seconds under 10 minutes, so the clock visibly moves', () => {
    expect(duration(7)).toBe('7 s');
    expect(duration(252)).toBe('4 min 12 s');
    expect(duration(660)).toBe('11 min');
    expect(duration(3720)).toBe('1 h 2 min');
  });
});
