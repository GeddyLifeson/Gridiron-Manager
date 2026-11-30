// X7.1.1 rule 3 team rivals formed by play in the live world (people/rivals.ts).
import { describe, expect, it } from 'vitest';
import type { GameResult, LiveWorld } from '../../src/loop/types.ts';
import { areRivals, formRivalries, meetingStakes, rivalsOf } from '../../src/people/rivals.ts';

function fakeWorld(): LiveWorld {
  const teams = [1, 2, 3, 4].map((id) => ({ id, rivalTeamIds: id === 3 ? [4] : id === 4 ? [3] : [] as number[] }));
  return {
    date: { seasonYear: 2030, dayIndex: 0 }, week: 0, results: [], systemState: new Map(),
    competitions: [{ id: 1, level: 'pro' }, { id: 2, level: 'college_top' }], teams,
  } as unknown as LiveWorld;
}
let gid = 1;
const game = (season: number, home: number, away: number, kind: GameResult['kind'], competitionId = 1, title = false): GameResult => ({
  gameId: gid++, competitionId, seasonYear: season, week: 20, homeTeamId: home, awayTeamId: away, homePoints: 20, awayPoints: 17, passPlays: 30, runPlays: 25, kind, title,
});
function season(w: LiveWorld, year: number, games: GameResult[]): number {
  w.date = { seasonYear: year, dayIndex: 0 };
  w.results = [];
  let formed = 0;
  for (const g of games) { w.results.push(g); formed += formRivalries(w); }
  formed += formRivalries(w); // a second read in the same pass adds nothing
  return formed;
}

describe('team rivals formed by play (X7.1.1 rule 3)', () => {
  it('stakes come from the X4.1.1 table: playoff 15, title 25, regular 0', () => {
    expect(meetingStakes('postseason', false)).toBe(15);
    expect(meetingStakes('postseason', true)).toBe(25);
    expect(meetingStakes('regular', false)).toBe(0);
  });

  it('three pro postseason meetings inside six seasons make two teams rivals, on both teams', () => {
    const w = fakeWorld();
    expect(season(w, 2030, [game(2030, 1, 2, 'regular'), game(2030, 1, 2, 'postseason')])).toBe(0);
    expect(season(w, 2032, [game(2032, 2, 1, 'postseason')])).toBe(0);
    expect(areRivals(w, 1, 2)).toBe(false);
    expect(season(w, 2035, [game(2035, 1, 2, 'postseason', 1, true)])).toBe(1);
    expect(areRivals(w, 1, 2) && areRivals(w, 2, 1)).toBe(true);
    expect(rivalsOf(w).formed).toHaveLength(1);
    expect(season(w, 2036, [game(2036, 1, 2, 'postseason')])).toBe(0);
  });

  it('meetings spread over more than six seasons and regular games form nothing', () => {
    const w = fakeWorld();
    season(w, 2030, [game(2030, 1, 2, 'postseason')]);
    season(w, 2033, [game(2033, 1, 2, 'postseason')]);
    expect(season(w, 2036, [game(2036, 1, 2, 'postseason')])).toBe(0);
    for (let y = 2040; y < 2043; y++) season(w, y, [game(y, 1, 3, 'regular')]);
    expect(areRivals(w, 1, 3)).toBe(false);
  });

  it('seeded rivals stay rivals and are not added twice', () => {
    const w = fakeWorld();
    for (let y = 2030; y < 2033; y++) season(w, y, [game(y, 3, 4, 'postseason')]);
    expect(w.teams.find((t) => t.id === 3)!.rivalTeamIds).toEqual([4]);
  });
});
