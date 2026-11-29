// The live console with the staff calling (thread "Fix staff play-calling in live games", 2026-11-29). Two faults the
// coordinator saw in the app: "Late: the quarterback will rush" on almost every stop of a staff-run game (it fired on
// the head coach's challenge and penalty prompts, 364 of 414 console stops in this probe), and the staff strip naming
// "coach #9000202" (placeholder ids) on a career with a live world. Now the Late flag and the latest-call markers belong
// to calls only, and the seat's chart seats the club's own coaches from the world's job rows.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, SeasonPlay } from '../../src/play/index.ts';
import { seatStaffIdsOf } from '../../src/play/gameday-seat.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';
import { consoleViewOfSession } from '../../src/read-models/game-calling/session-view.ts';
import { resolve, testConsoleConfig } from '../game-calling/fixtures.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};
const SEED = '3a5c7e9b1d2f4608';

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

describe('staff calling on the live console', () => {
  it('no Late flag or latest-call marker on a prompt that is not a call; the staff game runs to the end', () => {
    const built = seasons.buildSeason(CONTENT, 'pro_2026', { season: 2026, seedHex: SEED });
    const play = SeasonPlay.start(CONTENT, { ruleSetId: 'pro_2026', seasonYear: 2026, seedHex: SEED, resolver: 'reference', seatTeamKey: built.spec.teams[0]!.key });
    const session = play.openGame({ console: testConsoleConfig(), resolve, keyIntervalMs: 250, startMs: 0, liveMs: () => 6000 });
    expect(session.keptUnits).toEqual(['management']);
    let prompts = 0;
    for (let i = 0; i < 60_000 && !session.final; i++) {
      const open = session.driver.state.open;
      if (open) {
        const v = consoleViewOfSession(session, { keyFor: () => null });
        const t = open.request.type;
        if (v.step === 'prompt' && t !== 'snapping_call' && t !== 'opposing_call') {
          prompts++;
          expect(v.strip.late, t).toBe(false);
          expect(v.strip.latestTenths, t).toBeNull();
        }
      }
      session.wait(5000); session.resumeWatch();
    }
    expect(session.final).toBe(true);
    expect(prompts).toBeGreaterThan(100); // the head coach's challenge window after each play, penalty choices, the toss
  }, 300_000);

  it('the seat chart seats the club coaches from the live world, the user in the head coach slot', () => {
    const app = appWorldContent();
    const setup = generation.createSetup({
      seedHex: '00000000c0ffee01', size: 'small', historySeasons: 0, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
      eraProgression: false, firstSeasonYear: 2026,
    });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const holders = new Set([...world.jobs.values()].filter((j) => j.teamId === seat && j.holderPersonId !== null).map((j) => j.holderPersonId!));
    const ids = seatStaffIdsOf(world, seat, null);
    expect(ids.headCoach).toBeUndefined(); // no user person: the placeholder head coach stays
    for (const k of ['offense', 'defense', 'assistant'] as const) expect(holders.has(ids[k]!), k).toBe(true);
    // A user person on the club takes the head coach's slot and no staff slot.
    const user = ids.offense!;
    const withUser = seatStaffIdsOf(world, seat, user);
    expect(withUser.headCoach).toBe(user);
    expect(Object.entries(withUser).filter(([k, v]) => k !== 'headCoach' && v === user)).toEqual([]);

    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames });
    const sp = y.season;
    while (sp.nextSeatGame() === null) y.delegateWeek();
    const session = sp.openGame({ console: testConsoleConfig(), resolve, keyIntervalMs: 250, startMs: 0, liveMs: () => 6000, watch: null });
    const c = session.callers();
    for (const u of ['offense', 'defense'] as const) {
      expect(c[u].isUser).toBe(false);
      expect(holders.has(c[u].personId!), u).toBe(true);
      expect(world.people.get(c[u].personId!)?.name?.last, u).toBeTruthy();
    }
  }, 300_000);
});
