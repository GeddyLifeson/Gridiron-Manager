// Staff-run seat games go on film (N1, full-app test 2026-11-30: the film screens stayed empty unless the user called
// a game on the console). The tap only keeps each play's drawn path: the game's result is the same with or without it.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, seatDepthOf } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { SeatFilmRoom } from '../../src/week-loop/film-room.ts';
import { liveTap } from '../../src/presentation/live/index.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
/** TEST DOUBLE for the world's own games (not a result model). */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function staffGame(film: boolean): { points: readonly number[]; plays: number } {
  const app = appWorldContent();
  const setup = generation.createSetup({ seedHex: '00000000c0ffee01', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026', eraProgression: false, firstSeasonYear: 2026 });
  const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
  const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
  const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
  const sp = y.season;
  sp.setDepthChart(seatDepthOf(world, seat));
  while (sp.nextSeatGame() === null) y.delegateWeek();
  const room = new SeatFilmRoom(sp.seatTeamId, '00000000c0ffee01');
  if (film) {
    let tap: ReturnType<typeof liveTap> | null = null;
    sp.seatFilm = {
      tap: (r) => (tap = liveTap(r)).resolver,
      filed: (session, input) => {
        const records = session.events.flatMap((e) => (e.type === 'play_resolved' ? [e.record] : []));
        const t = tap!;
        room.file({ records, geometry: session.geometry, params: session.params, input, trajectory: (n) => t.trajectory(n) });
      },
    };
  }
  (sp as unknown as { advance: () => void }).advance = () => {};
  const o = sp.delegateGame();
  if (film) {
    expect(room.plays).toBeGreaterThan(100);
    expect((room.list('{}') as { total: number }).total).toBeGreaterThan(0);
  }
  return { points: o.points, plays: o.plays };
}

describe('staff-run seat game on film', () => {
  it('fills the seat film room and plays the same game as without film', () => {
    const filmed = staffGame(true);
    const plain = staffGame(false);
    expect(filmed).toEqual(plain);
  }, 300_000);
});
