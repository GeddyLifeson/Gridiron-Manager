// Regression (Marlon 2026-11-30, desktop build): a fresh career on a standard world stopped at "season 2026 cannot
// start: seat team 159 is not in the competition". The standard world holds a second college subdivision; the user's
// first job (lowest level), the entry seat and the team picker could all land there, but the season session builds the
// pro league and the top college subdivision only. Every path that seats him now keeps to competitions with a season
// (world turnover seatableTeam). This runs the app's own steps end to end: new game (runDraft) -> the past ->
// startCareer -> CareerYear.start -> his first job taken -> season 1 plays a week, for pro and college coaches on
// standard worlds with several seeds.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import * as career from '@gm/career';
import { loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { creationWorld, runDraft, startCareer, worldLogInput, type Draft } from '../../src/newgame/index.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model): home wins by a point. The seat's games are real (reference resolver). */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

const SEEDS = ['00000000c0ffee01', '1234567890abcdef', 'deadbeef00000001'];
const LEVELS = ['pro', 'college'] as const;

/** The draft with its world copied (startCareer places the user in the draft's world, so each start needs its own). */
function copyOf(d: Draft): Draft {
  const world = loop.unpackWorld(structuredClone(loop.packWorld(d.built.world)), worldLogInput());
  return { ...d, built: { ...d.built, world } };
}

describe('new career on a standard world: the first season starts', () => {
  for (const seedHex of SEEDS) {
    it(`seed ${seedHex}: new game, past, first job, season 1, for a pro and a college coach`, () => {
      const draft = runDraft({ seedHex, size: 'standard', historySeasons: 1, careerStartYear: 2026 }, 0, { binding: { games: doubleGames } });
      const w0 = draft.built.world;
      // The standard world has the lower subdivision this bug came from.
      expect(w0.competitions.length).toBeGreaterThan(turnover.seatableCompetitionIds(w0).size);
      // The creation screen's teams (team picker, entry seat) are all seatable.
      for (const t of creationWorld(w0, 2026).teams) expect(turnover.seatableTeam(w0, t.id)).toBe(true);
      for (const level of LEVELS) {
        const choices = { ...career.coach.choicesFromOrigin('college_player_staying_on', level, 7), name: { first: 'Pat', last: 'Doe' } };
        const r = startCareer(copyOf(draft), choices, `regression-${seedHex}-${level}`);
        if (!r.ok) throw new Error(`start refused: ${JSON.stringify(r.problems)}`);
        const { world, start } = r;
        expect(turnover.seatableTeam(world, start.seatTeamId)).toBe(true);
        const held = turnover.userJobsOf(world).held;
        expect(held.length).toBeGreaterThan(0);
        for (const h of held) expect(turnover.seatableTeam(world, h.teamId)).toBe(true);
        // The app's career root: the year starts at the entry seat (this threw before the fix when the seat was lower-level).
        const y = CareerYear.start({ world, content: CONTENT, seatTeamId: start.seatTeamId, games: doubleGames, resolver: 'reference' });
        // He takes his first held chair (as an accepted offer seats him): the season moves there and must start.
        const chair = world.jobs.get(held[0]!.seatId)!;
        world.jobs.set(chair.id, { ...chair, holderPersonId: world.userPersonId, holderSince: world.date, vacantSince: null });
        y.jobHuntPass();
        expect(y.seatTeamId).toBe(chair.teamId);
        expect(y.canCallGames).toBe(true);
        expect(y.season.options.seasonYear).toBe(2026);
        expect(y.delegateWeek()).toBe(true);
        expect(world.week).toBe(1);
      }
    }, 900_000);
  }
});
