// The app runs the career year (X12.1): a career port built on the year plays the season, every step it takes
// runs the world's week (the seat's games land in the world's results), the team screens see the year, and the
// offseason is refused until the season is over, then hands the host the coach's desk and the next season opens.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, turnover } from '@gm/world';
import { newgame, play } from '@gm/app-services';
import { startCareerSeason, type CareerDeskSave, type CareerPort } from '../../src/app-root/index.ts';
import { resolverFor } from '../../src/app-root/ConsoleHost.tsx';
import { DEFAULT_KEYMAP } from '../../src/shell/keymap.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function freshWorld(): loop.LiveWorld {
  const app = newgame.appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, eventTypes: turnover.TURNOVER_EVENT_TYPES });
}

describe('the app runs the career year', () => {
  it('runs the world each step through the port, shows the year to the screens, and opens the next season after the offseason', async () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = play.CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    const desks: CareerDeskSave[] = [];
    let saves = 0;
    const build = (): CareerPort => startCareerSeason(CONTENT, {
      level: y.level, ruleSetId: y.ruleSetId, seasonYear: y.season.options.seasonYear, seedHex: y.season.options.seedHex,
      seat: { world: y.world, teamId: y.seatTeamId }, live: { world: y.world, userPersonId: null }, year: y,
    }, {
      resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings, onSeasonChange: () => { saves += 1; },
      onOffseason: (d) => { desks.push(d); y.runOffseason(); },
    });
    const port = build();
    expect(port.seatWorld?.()?.year).toBe(y);
    // The season is not over: no offseason yet.
    expect(() => port.offseason!()).toThrow(/not over/);

    const week0 = y.view().worldWeek;
    const rows0 = world.results.filter((r) => r.competitionId === y.seatCompetitionId).length;
    await port.advanceToGameDay();
    await port.delegateGame();
    // The port drove the season session; the year's hook ran the world's week behind it.
    expect(y.view().worldWeek).toBeGreaterThan(week0);
    expect(world.results.filter((r) => r.competitionId === y.seatCompetitionId).length).toBeGreaterThan(rows0);
    expect(saves).toBeGreaterThan(0);

    // The staff run the rest of the season; then the office's offseason runs the world's season point.
    while (y.delegateWeek()) { /* the staff runs the season */ }
    expect(port.today().seasonOver).toBe(true);
    const year = world.date.seasonYear;
    await port.offseason!();
    expect(desks).toHaveLength(1);
    expect(world.date.seasonYear).toBe(year + 1);
    const next = build();
    expect(next.today().seasonYear).toBe(year + 1);
    expect(next.today().seasonOver).toBe(false);
  }, 900_000);
});
