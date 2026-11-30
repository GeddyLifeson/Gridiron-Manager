// C3 / I1.6.1: a game against a rival is a high-stakes game for the talks, like an elimination game.
import { describe, expect, it } from 'vitest';
import { gameday } from '@gm/career';
import type { loop } from '@gm/world';
import { seatGameStakes } from '../../src/play/index.ts';

const world = { teams: [{ id: 1, rivalTeamIds: [2] }, { id: 2, rivalTeamIds: [1] }, { id: 3, rivalTeamIds: [] }] } as unknown as loop.LiveWorld;

describe('seat game stakes', () => {
  it('rival and postseason games are high, other games normal', () => {
    expect(seatGameStakes(world, 1, 2, false)).toBe('high');
    expect(seatGameStakes(world, 1, 3, false)).toBe('normal');
    expect(seatGameStakes(world, 1, 3, true)).toBe('high');
    expect(seatGameStakes(world, 1, null, false)).toBe('normal');
  });
  it('the stakes reach the talk: an emotional talk to a young team helps more before a rival game', () => {
    const talk = (stakes: 'normal' | 'high') => gameday.pregameTalk({ theme: 'emotional', stakes, youngShare: 0.6, sameThemeStreak: 0, keys: [] }).focusZ;
    expect(talk(seatGameStakes(world, 1, 2, false))).toBeGreaterThan(talk(seatGameStakes(world, 1, 3, false)));
  });
});
