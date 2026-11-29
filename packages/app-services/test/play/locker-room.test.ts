// The locker room in a live career (career wiring audit item 8): the talks the user queues are given and
// scored after each seat game, the room and the crisis engine run every week on the user's team, and all of
// it is saved with the world (same world hash after a restore).
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { crisis, gameday } from '@gm/career';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, lockerRoomState, lockerRoomWeek, CRISIS_CATALOGUE, LOCKER_ROOM_KEY } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
import { WORLD_EVENT_TYPES } from '../../src/newgame/event-types.ts';

const ROOT = resolvePath(import.meta.dirname, '../../../..');
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const read = (...p: string[]): any => JSON.parse(readFileSync(join(ROOT, ...p), 'utf8'));
const CONTENT: seasons.LeagueContent = {
  proLeague: read('packages', 'football-content', 'data', 'world', 'pro-league.json'),
  college: read('packages', 'football-content', 'data', 'world', 'college.json'),
  proLeagueRules: read('packages', 'rules-data', 'data', 'league', 'proleague_2026.json'),
  collegeLeagueRules: read('packages', 'rules-data', 'data', 'league', 'collegeleague_2026.json'),
};

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

function freshWorld(): loop.LiveWorld {
  const app = appWorldContent();
  const setup = generation.createSetup({
    seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
    eraProgression: false, firstSeasonYear: 2026,
  });
  return loop.createWorld({ setup, content: app.content, names: app.names, eventTypes: WORLD_EVENT_TYPES });
}

const teamAt = (w: loop.LiveWorld, level: string): number => w.teams.find((t) => turnover.levelOfTeam(w, t.id) === level)!.id;

/** The seat team's staff member who stands in for the user (the world here was made without a new-game user). */
function seatUser(w: loop.LiveWorld, teamId: number): number {
  const j = [...w.jobs.values()].sort((a, b) => a.id - b.id).find((x) => x.teamId === teamId && x.holderPersonId !== null)!;
  return j.holderPersonId!;
}

describe('career locker room', () => {
  it('gives the queued talks after seat games, runs the room and crisis weeks, and saves', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = seatUser(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });

    expect(() => y.queueTalks({ pregame: 'shout' as gameday.PregameTheme })).toThrow();
    y.queueTalks({ pregame: 'calm_detailed', postgame: 'level' });
    let weeks = 0;
    while (y.lockerRoom().talks.length === 0 && weeks < 8) { y.delegateWeek(); weeks++; }
    const talks = y.lockerRoom().talks;
    expect(talks).toHaveLength(1);
    const t = talks[0]!;
    expect(t.pregame).toBe('calm_detailed');
    expect(t.postgame).toBe('level');
    expect(t.fit).not.toBeNull();
    // The bible's caps hold (I1.6.1, I10.2.1); credibility is the room's buy-in, 0 to 1.
    expect(Math.abs(t.moraleZ)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(t.pregameFocusZ)).toBeLessThanOrEqual(0.1);
    expect(t.credibility).toBeGreaterThan(0);
    expect(t.credibility).toBeLessThanOrEqual(1);
    // The queue clears: the next game has no talks unless the user queues them.
    expect(y.lockerRoom().queued.postgame).toBeNull();
    expect(y.lastWeek.locker).not.toBeNull();

    // Next game with nothing queued: no postgame effect, the pregame falls to a coordinator (neutral).
    const before = y.lockerRoom().talks.length;
    for (let i = 0; i < 8 && y.lockerRoom().talks.length === before; i++) y.delegateWeek();
    const second = y.lockerRoom().talks.at(-1)!;
    expect(second.pregame).toBe('none');
    expect(second.pregameFocusZ).toBe(0);
    expect(second.postgame).toBe('none');
    expect(second.moraleZ).toBe(0);

    // The state is in the save and the world comes back with the same hash, and stays in step.
    expect(world.systemState.has(LOCKER_ROOM_KEY)).toBe(true);
    const saved = JSON.parse(JSON.stringify(y.save()));
    const back = CareerYear.restore({ content: CONTENT, games: doubleGames, resolver: 'reference' }, saved);
    expect(back.view().worldHash).toBe(y.view().worldHash);
    expect(back.lockerRoom()).toEqual(y.lockerRoom());
    y.delegateWeek(); back.delegateWeek();
    expect(back.view().worldHash).toBe(y.view().worldHash);
  }, 600_000);

  it('opens a queued crisis on the user team and writes it to the history log', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = seatUser(world, seat);
    const s = lockerRoomState(world);
    // An off-field incident on a generated adult on the roster, as the weekly outside draw would propose it.
    // (Family emergencies need a household object, which no world person carries yet, so the guard refuses them.)
    const subject = (world.rosters.get(seat) ?? []).find((id) => world.people.get(id)?.origin === 'generated')!;
    const trig: crisis.Trigger = { typeId: 'off_field_incident', teamId: seat, subjectIds: [subject], causeEventIds: [], date: world.date, severity: 1 };
    const logBefore = world.log.size;
    // Proposed through the same context the week builds; the week then opens it.
    s.crisis.queue.push({ seq: s.crisis.nextSeq++, trigger: trig, severity: 1, queuedOn: world.date });
    const wk = lockerRoomWeek(world, seat, 'pro');
    expect(wk.crisesOpened).toHaveLength(1);
    expect(crisis.openFor(s.crisis, seat)[0]!.typeId).toBe('off_field_incident');
    expect(world.log.size).toBeGreaterThan(logBefore);
    expect(CRISIS_CATALOGUE.crises.length).toBeGreaterThan(0);
  });
});
