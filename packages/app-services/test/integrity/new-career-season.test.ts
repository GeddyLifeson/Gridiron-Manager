// Regression (Marlon 2026-11-30, desktop build): a fresh career on a standard world stopped at "season 2026 cannot
// start: seat team 159 is not in the competition". The standard world holds a second college subdivision, but the season
// session builds the pro league and the top college subdivision only (world season/leagues.ts). The new-game team list
// (team picker and the drawn entry seat), the first-job chairs and the job market could all put him on a team of that
// lower subdivision; the season then had no row for his team. Every path that seats him now keeps to competitions with a
// season (world turnover seatableTeam).
//
// The check here does not use seatableTeam: a team "can be seated" when the season builder itself, run with no seat,
// lists the team's content key among its competition's teams. It runs the app's own steps end to end: new game
// (runDraft) -> the past -> startCareer -> CareerYear.start -> his first job taken -> season 1 plays a week, for a pro
// and a college coach, on standard worlds with three seeds.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import * as career from '@gm/career';
import { loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, contentKeyOfWorldTeam } from '../../src/play/index.ts';
import { seatableCreationTeams, entrySeatTeamId, runDraft, startCareer, worldLogInput, type Draft } from '../../src/newgame/index.ts';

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
/** Coach seeds tried for the drawn entry seat (about half the college teams of a standard world were lower-subdivision). */
const COACH_SEEDS = 64;

/** Content keys of the teams each season builder plays (its standings teams), read from the builder with no seat. */
function seasonKeys(seedHex: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const ruleSetId of ['pro_2026', 'college_2026']) {
    for (const t of seasons.buildSeason(CONTENT, ruleSetId, { season: 2026, seedHex, seatTeamKey: null }).spec.teams) out.add(t.key);
  }
  return out;
}

/** Whether the season session can seat this world team: its content key is a team of a built season. */
function canSeat(world: loop.LiveWorld, keys: ReadonlySet<string>, teamId: number): boolean {
  try { return keys.has(contentKeyOfWorldTeam(CONTENT, world, teamId)); } catch { return false; }
}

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
      const keys = seasonKeys(seedHex);
      // The standard world has teams no season builder plays (the lower subdivision this bug came from).
      expect(w0.teams.some((t) => loop.isActive(w0, t.id, 2026) && !canSeat(w0, keys, t.id))).toBe(true);
      // The new-game team list (team picker, entry seat draw): every team on it has a season.
      const offered = seatableCreationTeams(w0, 2026);
      expect(offered.filter((t) => !canSeat(w0, keys, t.id)).map((t) => t.id)).toEqual([]);
      expect(new Set(offered.map((t) => t.level))).toEqual(new Set(LEVELS));
      // The drawn entry seat, over many coach seeds, at both levels.
      for (const level of LEVELS) {
        for (let s = 0; s < COACH_SEEDS; s++) {
          const id = entrySeatTeamId(w0, level, 2026, seedHex, s);
          expect(id !== null && canSeat(w0, keys, id), `${level} entry seat ${id} for coach seed ${s}`).toBe(true);
        }
      }
      for (const level of LEVELS) {
        const choices = { ...career.coach.choicesFromOrigin('college_player_staying_on', level, 7), name: { first: 'Pat', last: 'Doe' } };
        const r = startCareer(copyOf(draft), choices, `regression-${seedHex}-${level}`);
        if (!r.ok) throw new Error(`start refused: ${JSON.stringify(r.problems)}`);
        const { world, start } = r;
        expect(canSeat(world, keys, start.seatTeamId)).toBe(true);
        const held = turnover.userJobsOf(world).held;
        expect(held.length).toBeGreaterThan(0);
        expect(held.filter((h) => !canSeat(world, keys, h.teamId)).map((h) => h.teamId)).toEqual([]);
        // The app's career root: the year starts at the entry seat (this is where "season 2026 cannot start" was thrown).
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
