// The first-job hunt in the career year (S2, S6; Marlon 2026-11-29: start at the lowest play-calling seat, hired on
// real fit). He holds no job at the start; each "wait" is one turn of the hiring winter; a job taken before a game is
// played moves the season to that team.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import type { PersonRecord } from '@gm/schema';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { bindSystems } from '../../src/newgame/binding.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model): home wins by a point. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function placedWorld(): { world: loop.LiveWorld; user: number } {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2025,
  });
  const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  // One season of history, so staffs have a past he can have worked on.
  const b = bindSystems(world, { games: doubleGames });
  loop.runSeason(world, b.systems, b.schedule);
  const last = world.seasons.at(-1)!.seasonYear;
  const chair = turnover.firstJobChairs(world, 50).find((j) => world.staffSeasons.some((x) => x.seasonYear === last && x.teamId === j.teamId && x.headCoachId !== null))!;
  const model = [...world.people.values()][0]!;
  const id = Math.max(...world.people.keys()) + 1;
  const { playing: _p, coaching: _c, scouting: _s, ...rest } = model;
  const me = {
    ...rest, id, origin: 'user', provenance: null, externalRef: null, roles: ['coach'],
    name: { first: 'Test', last: 'Newcoach', suffix: null, nickname: null },
    traitBlock: { facets: {}, values: {}, goals: [], schemaVersion: 1, source: 'user' },
  } as PersonRecord;
  // A season as a graduate assistant on that staff (F-first-hire-0001: first jobs come through who you worked for).
  generation.placeUser(world, me, [{ kind: turnover.BACKGROUND_WORKED, seasonYear: last, teamId: chair.teamId }]);
  world.nextIds['person'] = Math.max(world.nextIds['person'] ?? 0, id + 1);
  return { world, user: id };
}

describe('first-job hunt in the career year', () => {
  it('waits turn the hiring winter with the calendar still; a job taken before kickoff moves the season there', () => {
    const { world, user } = placedWorld();
    const held = turnover.openFirstJobs(world);
    const provisional = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: provisional, games: doubleGames, resolver: 'reference' });
    expect(y.huntState()).toMatchObject({ hired: false, held: held.length, live: 0, canMoveSeat: true });
    expect(y.canCallGames).toBe(false);
    for (const h of held) turnover.applyForJob(world, h.seatId);
    // The panels answer with the calendar standing still (world test job-hunt.test.ts follows the searches through).
    const r = y.jobHuntPass();
    expect(world.week).toBe(0);
    expect(r.seatMoved).toBe(false);
    expect(turnover.userJobsOf(world).applications.every((a) => a.stage !== 'applied')).toBe(true);
    // He takes a chair (as an accepted offer seats him on the next pass): the season moves to that team before kickoff.
    const chair = world.jobs.get(held[0]!.seatId)!;
    world.jobs.set(chair.id, { ...chair, holderPersonId: user, holderSince: world.date, vacantSince: null });
    const moved = y.jobHuntPass();
    expect(moved.seatMoved).toBe(true);
    expect(y.seatTeamId).toBe(chair.teamId);
    expect(y.canCallGames).toBe(true);
    expect(y.huntState()).toMatchObject({ hired: true, seatTeamId: chair.teamId });
    // The rebuilt season plays on from there, and once a week has run the seat no longer moves.
    expect(y.delegateWeek()).toBe(true);
    expect(world.week).toBe(1);
    expect(y.huntState().canMoveSeat).toBe(false);
  }, 300_000);
});
