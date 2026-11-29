// The game day record in the career (play/game-day.ts): kept once per game, carried into the week, and saved
// with the world's system state rows (the live-world save).
import { describe, expect, it } from 'vitest';
import { seedFromHex } from '@gm/engine-core';
import { systemStateFromRows, systemStateRows } from '@gm/schema';
import type { loop } from '@gm/world';
import { gameFrame, play } from '../../src/index.ts';

const world = (): loop.LiveWorld => ({ seed: seedFromHex('0011223344556677'), systemState: new Map(), week: 5 }) as unknown as loop.LiveWorld;

function fakeGame() {
  const g = { events: [] as { type: string }[], final: false, userSide: 0 as 0 | 1, period: 1, score: [0, 0] as [number, number], gameId: 11, rules: { id: 'pro_2026' }, geometry: {} as never, params: {} as never,
    streams: () => { let i = 0; return { name: 'coachAI', draws: 0, nextU32: () => 0, uniform: () => ((i++ * 0.37) % 1) }; },
    situation() { return { period: g.period, score: g.score }; } };
  return g;
}

/** A played frame: kickoff, halftime, a win, a proud talk, the first day-after option, and the news conference skipped. */
function playedRecord(skip: boolean): gameFrame.FrameRecord {
  const g = fakeGame();
  const f = gameFrame.frameForSession(g as never);
  f.send({ type: 'pregame.run_to_kickoff' });
  g.period = 3; f.send({ type: 'halftime.end' });
  g.score = [21, 10]; g.final = true;
  expect(f.send({ type: 'postgame.talk', tone: 'proud', points: [], callouts: [] })).toBe(true);
  expect(f.send({ type: 'postgame.day_after', choice: f.view().choices.dayAfter[0]! } as never)).toBe(true);
  if (skip) f.send({ type: 'postgame.skip_media' });
  return f.record();
}

describe('game day record in the career', () => {
  it('keeps each game once and carries morale, credibility, recovery and acts into the week', () => {
    const w = world();
    const r = playedRecord(true);
    expect(play.appendGameDay(w, r, { seasonYear: 2026, week: 5 })).toBe(true);
    expect(play.appendGameDay(w, r, { seasonYear: 2026, week: 5 })).toBe(false);
    const c = play.gameDayCarry(w, 2026);
    expect(c.games).toBe(1);
    expect(c.moraleZ).toBeCloseTo(r.effects.moraleZ, 12);
    expect(c.moraleZ).not.toBe(0);
    expect(c.credibility).toBeCloseTo(r.effects.credibilityDelta, 12);
    expect(c.recoveryDays).toBe(r.effects.recoveryDays);
    expect(c.acts).toBe(1);
    expect(play.gameDayCarry(w, 2027).games).toBe(0);
    expect(play.gameDayOf(w, '11')?.postgame.talk?.tone).toBe('proud');
  });

  it('rides in the save: the system state rows give back the same record', () => {
    const w = world();
    play.appendGameDay(w, playedRecord(false), { seasonYear: 2026, week: 5 });
    const back = systemStateFromRows(systemStateRows(w.systemState));
    expect(JSON.stringify(back.get(play.GAMEDAY_KEY))).toBe(JSON.stringify(w.systemState.get(play.GAMEDAY_KEY)));
  });
});
