// The locker room in a live career (career wiring audit item 8): the talks the user queues are given and
// scored after each seat game, the room and the crisis engine run every week on the user's team, and all of
// it is saved with the world (same world hash after a restore).
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { crisis, gameday } from '@gm/career';
import { generation, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear, lockerRoomState, lockerRoomWeek, roomGameMods, userPowers, CRISIS_CATALOGUE, LOCKER_ROOM_KEY } from '../../src/play/index.ts';
import { lockerRoom as locker } from '@gm/career';
import { appWorldContent } from '../../src/newgame/content.ts';
import { resolve, testConsoleConfig } from '../game-calling/fixtures.ts';
import { relationshipStore } from '../../src/relationships/index.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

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
  return loop.createWorld({ setup, content: app.content, names: app.names, ...worldLogInput() });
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

  it('L2.2.1: the players elect six captains (3 offense, 2 defense, 1 special teams) at the first pass; one change a season at a trust cost', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = seatUser(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    expect(y.captains().captains).toHaveLength(0);
    y.delegateWeek();
    const c = y.captains();
    expect(c.method).toBe('vote');
    expect(c.captains).toHaveLength(6);
    const units = c.captains.map((x) => x.unit);
    expect(units.filter((u) => u === 'offense')).toHaveLength(3);
    expect(units.filter((u) => u === 'defense')).toHaveLength(2);
    expect(units.filter((u) => u === 'special_teams')).toHaveLength(1);
    // 26 of 27 real season-long captain groups include a quarterback; the vote here should too.
    const pos = (id: number): string | undefined => world.people.get(id)?.playing?.position;
    expect(c.captains.some((x) => pos(x.id) === 'QB')).toBe(true);
    const ids = c.captains.map((x) => x.id);
    expect(new Set(ids).size).toBe(6);
    // Elected once: the next week keeps the same captains.
    y.delegateWeek();
    expect(y.captains().captains.map((x) => x.id)).toEqual(ids);
    // A veto: the vetoed captain is replaced and the whole room pays trust (L2.2.1: -6 team-wide).
    const coach = world.userPersonId!;
    const trustOf = (id: number): number => relationshipStore(world).records[`${id}:${coach}`]?.trust ?? NaN;
    const other = (world.rosters.get(seat) ?? []).find((id) => !ids.includes(id))!;
    const bystander = (world.rosters.get(seat) ?? []).find((id) => id !== other && !ids.includes(id))!;
    const before = trustOf(bystander);
    const after = y.changeCaptains({ method: 'vote_with_veto', out: ids[0]!, in: other });
    expect(after.captains.map((x) => x.id)).toContain(other);
    expect(after.captains.map((x) => x.id)).not.toContain(ids[0]);
    expect(after.mayChange).toBe(false);
    if (Number.isFinite(before)) expect(trustOf(bystander)).toBeCloseTo(Math.max(0, before - 6), 6);
    else expect(trustOf(bystander)).toBeLessThan(100);
    expect(() => y.changeCaptains({ method: 'appoint', ids })).toThrow();
    // Saved with the world.
    const back = CareerYear.restore({ content: CONTENT, games: doubleGames, resolver: 'reference' }, JSON.parse(JSON.stringify(y.save())));
    expect(back.captains()).toEqual(y.captains());
    expect(back.view().worldHash).toBe(y.view().worldHash);
  }, 600_000);

  it('L2.5.1: a players-only meeting is held at most once per losing streak', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = seatUser(world, seat);
    const opp = world.teams.find((t) => t.id !== seat && turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    lockerRoomWeek(world, seat, 'pro');
    const s = lockerRoomState(world);
    // Make the captains the room's leaders (influence above 70 is the bible's line): set their leadership high.
    for (const id of s.captains!.ids) { const p = world.people.get(id)!; (p.traitBlock.facets as Record<string, number>)['leadership'] = 100; }
    const loss = (gameId: number): loop.GameResult => ({ ...world.results[0], gameId, seasonYear: world.date.seasonYear, homeTeamId: opp, awayTeamId: seat, homePoints: 10, awayPoints: 3 } as loop.GameResult);
    world.results.push(loss(9_000_001), loss(9_000_002));
    lockerRoomWeek(world, seat, 'pro');
    lockerRoomWeek(world, seat, 'pro');
    world.results.push(loss(9_000_003));
    lockerRoomWeek(world, seat, 'pro');
    const held = s.meetings ?? [];
    expect(held).toHaveLength(1);
    expect(held[0]!.streak).toBe(2);
  }, 600_000);

  it('brings the room to the seat game: team discipline and the queued pregame talk ride on the seat team only', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = seatUser(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    for (let i = 0; i < 8 && y.season.benchSetup() === null; i++) y.delegateWeek();
    const bench = y.season.benchSetup()!;
    expect(bench).not.toBeNull();
    const other = bench.side === 0 ? 1 : 0;
    // Nothing queued: discipline from the room (inside the L3.4.1 bounds), no talk.
    const mine0 = bench.input.teams[bench.side];
    expect(mine0.talkFocus).toBeUndefined();
    const td = mine0.teamDiscipline;
    expect(td.offPresnap!).toBeGreaterThanOrEqual(0.95); expect(td.offPresnap!).toBeLessThanOrEqual(1.05);
    expect(td.defPresnap!).toBeGreaterThanOrEqual(0.85); expect(td.defPresnap!).toBeLessThanOrEqual(1.15);
    expect(td.defCoverage).toBeGreaterThanOrEqual(0.9); expect(td.defCoverage).toBeLessThanOrEqual(1.1);
    expect(bench.input.teams[other].teamDiscipline).toEqual({ defCoverage: 1, postPlay: 1 });
    expect(bench.input.teams[other].talkFocus).toBeUndefined();
    // A queued talk reaches the game as the I1.6.1 focus, gone by the end of the first quarter; the same value is recorded after it.
    y.queueTalks({ pregame: 'challenge_unit' });
    const mods = roomGameMods(world, seat, 'labour_agreement', false);
    const mine = y.season.benchSetup()!.input.teams[bench.side];
    if (mods.talkFocus.length === 0) expect(mine.talkFocus).toBeUndefined();
    else {
      expect(mine.talkFocus).toEqual(mods.talkFocus);
      expect(mine.talkFocus![0]!.untilGameMin).toBe(15);
      expect(Math.abs(mine.talkFocus![0]!.z)).toBeLessThanOrEqual(0.1);
    }
    // A lost room puts every multiplier at its worst bound (L2.5.2, L3.4.1).
    lockerRoomState(world).room = { ...lockerRoomState(world).room, flag: true };
    const lost = y.season.benchSetup()!.input.teams[bench.side].teamDiscipline;
    expect(lost).toEqual({ defCoverage: 1.1, postPlay: 1.075, offPresnap: 1.05, defPresnap: 1.15 });
    const n = y.lockerRoom().talks.length;
    for (let i = 0; i < 8 && y.lockerRoom().talks.length === n; i++) y.delegateWeek();
    expect(y.lockerRoom().talks.at(-1)!.pregameFocusZ).toBe(mods.talkFocus[0]?.z ?? 0);
    expect(locker.NEUTRAL_DISCIPLINE.off_presnap).toBe(1);
  }, 600_000);

  it('I8.2.2: the halftime talk on the console is scored by the pregame rules and recorded with the game', () => {
    const world = freshWorld();
    const seat = teamAt(world, 'pro');
    world.userPersonId = seatUser(world, seat);
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    for (let i = 0; i < 8 && y.season.nextSeatGame() === null; i++) y.delegateWeek();
    expect(() => y.halftimeTalk('emotional')).toThrow(/no game/);
    const session = y.season.openGame({ console: testConsoleConfig(), resolve, keyIntervalMs: 250, startMs: 0, liveMs: () => 6000, keep: [], watch: null, halftimeStop: true });
    expect(session.halftime).toBe(true);
    const t = y.halftimeTalk('emotional');
    expect(Math.abs(t.z)).toBeLessThanOrEqual(0.1);
    expect(t.untilGameMin).toBe(45);
    expect(session.halftimeTalkGiven?.z).toBe(t.z);
    for (let i = 0; i < 60_000 && !session.final; i++) { session.wait(5000); session.resumeWatch(); }
    y.finishGame();
    expect(y.lockerRoom().talks.at(-1)!.halftime).toEqual({ theme: 'emotional', focusZ: t.z });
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

    // L9.3.1: the user's acts. Addressing the team before it finds out writes a told-first memory on every roster
    // record about him (the relationship store owns it); an act needing roster power he lacks is an ask.
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    const opts = y.crisisOptions();
    expect(opts).toHaveLength(1);
    const ids = opts[0]!.acts.map((a) => a.act.id);
    expect(ids).toContain('address_team');
    const powers = userPowers(world, seat);
    expect(powers.has('discipline')).toBe(true);
    for (const a of opts[0]!.acts) if (a.power !== null) expect(a.mode).toBe(powers.has(a.power) ? 'do' : 'ask');
    const coach = world.userPersonId!;
    const someone = (world.rosters.get(seat) ?? []).find((id) => id !== coach)!;
    const before = relationshipStore(world).records[`${someone}:${coach}`]?.trust ?? null;
    const r = y.takeCrisisAct(opts[0]!.crisisId, { actId: 'address_team', targetIds: [], truthful: true });
    expect(r.orders).toBeGreaterThan(0);
    expect(r.applied).toBeGreaterThan(0);
    const rec = relationshipStore(world).records[`${someone}:${coach}`]!;
    expect(rec.memories.at(-1)!.kind).toBe('told_before_depth_chart');
    if (before !== null) expect(rec.trust).toBeGreaterThanOrEqual(before);
    // Applied orders leave the queue; orders for owners not kept yet stay.
    expect(lockerRoomState(world).orders.every((o) => !(o.kind === 'group_memory' && o.group === 'team'))).toBe(true);
  }, 600_000);
});
