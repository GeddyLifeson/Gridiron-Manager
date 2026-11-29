// The seat's games field the world's own people (flow integrity finding: 0 of 44 seat players came from the world):
// both clubs' dressed sides are their world rosters at their own ratings, a roster move or a rating change shows up
// in the next game, and the game's stat lines name world people.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { describe, it, expect } from 'vitest';
import { generation, health, loop, season as seasons, turnover } from '@gm/world';
import { CareerYear } from '../../src/play/index.ts';
import { appWorldContent } from '../../src/newgame/content.ts';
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

const Q = seasons.OFFENSE_ROLES.indexOf('Q');

describe('seat games on world rosters', () => {
  it('fields both clubs\' world people, follows roster moves and ratings, and credits world people', () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    expect(y.season.worldRosters).toBe(true);
    while (y.season.nextSeatGame() === null) y.delegateWeek();
    const game = y.season.nextSeatGame()!;
    const oppSeason = game.side === 0 ? game.context.fixture.away : game.context.fixture.home;
    const opp = y.worldTeamOf(oppSeason)!;
    const setup = () => y.season.benchSetup()!;

    // 1. Every dressed player of each side is on that club's world roster, at his own ratings; 44 of 44 starters.
    const { input, side } = setup();
    const own = input.teams[side], theirs = input.teams[side === 0 ? 1 : 0];
    const onRoster = (teamId: number) => new Set(world.rosters.get(teamId) ?? []);
    for (const [team, teamId] of [[own, seat], [theirs, opp]] as const) {
      const r = onRoster(teamId);
      for (const p of team.players) {
        expect(r.has(p.playerId)).toBe(true);
        const person = world.people.get(p.playerId)!;
        expect(p.position).toBe(person.playing!.position);
        for (const [a, v] of Object.entries(person.playing!.attributes)) if (a in p.attributes) expect(p.attributes[a]).toBe(v);
      }
      const starters = [...team.depth.offense!, ...team.depth.defense!];
      expect(starters.filter((id) => r.has(id))).toHaveLength(22);
    }

    // 2. A roster move reaches the next game: every seat quarterback released, another club's quarterback signed (he starts).
    const qb = own.depth.offense![Q]!;
    const isQb = (id: number) => world.people.get(id)?.playing?.position === 'QB';
    const signed = (world.rosters.get(opp) ?? []).find((id) => isQb(id) && id !== theirs.depth.offense![Q])!;
    expect(signed).toBeDefined();
    world.rosters.set(seat, [...world.rosters.get(seat)!.filter((id) => !isQb(id)), signed]);
    world.rosters.set(opp, world.rosters.get(opp)!.filter((id) => id !== signed));
    const moved = setup();
    const ownNow = moved.input.teams[moved.side];
    expect(ownNow.players.some((p) => p.playerId === qb)).toBe(false);
    expect(ownNow.depth.offense![Q]).toBe(signed);

    // 3. A rating change (development, practice) reaches the next game.
    const starter = ownNow.depth.defense![0]!;
    const person = world.people.get(starter)!;
    const attr = Object.keys(person.playing!.attributes)[0]!;
    // A new rating block, as the development step writes one (blocks are frozen once packed).
    world.people.set(starter, { ...person, playing: { ...person.playing!, attributes: { ...person.playing!.attributes, [attr]: 99 } } });
    const rated = setup();
    expect(rated.input.teams[rated.side].players.find((p) => p.playerId === starter)!.attributes[attr]).toBe(99);

    // 4. The staff plays the game: its lines name world people of the two clubs, not slot ids.
    const outcome = y.season.delegateGame();
    const ids = new Set([...ownNow.players, ...moved.input.teams[moved.side === 0 ? 1 : 0].players].map((p) => p.playerId));
    expect(outcome.lines.length).toBeGreaterThan(20);
    for (const l of outcome.lines) expect(ids.has(l.playerId)).toBe(true);
  }, 600_000);

  it('keeps world rosters after a save and restore', () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    const back = CareerYear.restore({ content: CONTENT, games: doubleGames, resolver: 'reference' }, JSON.parse(JSON.stringify(y.save())));
    expect(back.season.worldRosters).toBe(true);
    while (back.season.nextSeatGame() === null) back.delegateWeek();
    const { input, side } = back.season.benchSetup()!;
    const r = new Set(back.world.rosters.get(seat) ?? []);
    expect(input.teams[side].players.every((p) => r.has(p.playerId))).toBe(true);
  }, 600_000);
});

describe('the rest of the league and injuries', () => {
  it('plays the seat league\'s other games on world rosters and hands their injuries to the world\'s health step', () => {
    const world = freshWorld();
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference' });
    // Every other game of the coming step goes to the pool with both clubs' world people.
    const jobs = y.season.stepJobs();
    expect(jobs.length).toBeGreaterThan(0);
    for (const j of jobs) {
      expect(j.teams && j.worldTeamIds).toBeTruthy();
      ([0, 1] as const).forEach((s) => {
        const r = new Set(world.rosters.get(j.worldTeamIds![s]) ?? []);
        expect(j.teams![s]!.players.every((p) => r.has(p.playerId))).toBe(true);
      });
    }
    // An injury from a season-session game (the reference resolver makes none, so one is handed in) opens a D11 case.
    const victim = world.rosters.get(seat)![0]!;
    const take = y.season.takeInjuries.bind(y.season);
    let once = true;
    y.season.takeInjuries = () => {
      const r = take();
      if (!once) return r;
      once = false;
      return { games: r.games + 1, injuries: [...r.injuries, { personId: victim, teamId: seat, mechanism: 'contact_lower', region: 'knee', severitySeed: 0.9, headImpact: false, evaluationMissed: false }] };
    };
    y.delegateWeek();
    const cases = health.healthOf(world).cases.filter((c) => c.personId === victim);
    expect(cases.length).toBe(1);
    // A known case that is not cleared keeps him out of the seat's next game.
    expect(cases[0]!.shown).toMatchObject({ known: true, state: 'not_cleared' });
    while (y.season.nextSeatGame() === null) y.delegateWeek();
    const { input, side } = y.season.benchSetup()!;
    expect(input.teams[side].players.some((p) => p.playerId === victim)).toBe(false);
  }, 600_000);
});
