// The offseason window in the app (audit item 7, OD-01..05): after the season point the office offers the draft
// and free agency; the draft room takes the user's board (list moves, no picks) and the free agency screen his
// signing list; both reach the career year's offseason desk, which the world's moves step reads. The first step
// closes the window.
import { readFileSync } from 'node:fs';
import { join, resolve as resolvePath } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { generation, loop, turnover } from '@gm/world';
import { newgame, play } from '@gm/app-services';
import { startCareerSeason } from '../../src/app-root/index.ts';
import { CareerRoot } from '../../src/app-root/CareerRoot.tsx';
import { teamSources } from '../../src/app-root/sources/team.ts';
import { resolverFor } from '../../src/app-root/ConsoleHost.tsx';
import { DEFAULT_KEYMAP } from '../../src/shell/keymap.ts';
import { draftRoomRoute } from '../../src/screens/draft-room/index.ts';
import { freeAgencyRoute } from '../../src/screens/free-agency/index.ts';
import { Shell } from '../../src/shell/index.ts';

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

/** A small world (8 pro clubs, 6 schools) so a whole season and the season point run in a test. */
function trimmedApp(): newgame.AppWorldContent {
  const app = newgame.appWorldContent();
  const c = app.content;
  const clubs = c.pro.league.clubs.slice(0, 8);
  const clubIds = new Set(clubs.map((x) => x.id));
  const conf = c.college.conferences[0]!;
  const schoolIds = new Set(conf.memberIds.slice(0, 6));
  return {
    ...app,
    content: {
      ...c,
      pro: { league: { ...c.pro.league, clubs }, stadiums: c.pro.stadiums.filter((s) => clubIds.has(s.clubId)), rivalries: c.pro.rivalries.filter((r) => clubIds.has(r.a) && clubIds.has(r.b)) },
      college: { ...c.college, conferences: [{ ...conf, memberIds: [...schoolIds] }], independents: [], schools: c.college.schools.filter((s) => schoolIds.has(s.id)), rivalries: c.college.rivalries.filter((r) => schoolIds.has(r.a) && schoolIds.has(r.b)) },
      collegeLevelsBySize: { full: ['college_top'], standard: ['college_top'], small: ['college_top'] },
    },
  };
}

describe('the offseason window in the app', () => {
  it('offers the draft and free agency, takes the user\'s lists on the desk, and closes on the first step', () => {
    const app = trimmedApp();
    const setup = generation.createSetup({
      seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
      eraProgression: false, firstSeasonYear: 2026,
    });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, ...newgame.worldLogInput() });
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = play.CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference', worldContent: app });
    const port0 = (): ReturnType<typeof startCareerSeason> => startCareerSeason(CONTENT, {
      level: y.level, ruleSetId: y.ruleSetId, seasonYear: y.season.options.seasonYear, seedHex: y.season.options.seedHex,
      seat: { world: y.world, teamId: y.seatTeamId }, live: { world: y.world, userPersonId: null }, year: y,
    }, { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings });

    // In season: the window is shut, the hosts exist but show nothing, and the office offers no draft.
    const inSeason = teamSources(port0());
    expect(inSeason.draftRoom?.view()).toBeNull();
    expect(inSeason.freeAgency?.signings?.()).toBeNull();
    while (y.delegateWeek()) { /* the staff runs the season */ }
    y.runOffseason();
    expect(y.offseasonOpen).toBe(true);

    // The next season's port: the office offers the draft and free agency before the first step.
    const port = port0();
    const office = renderToStaticMarkup(createElement(CareerRoot, { port }));
    expect(office).toContain('data-offseason-window');
    expect(office).toContain('data-go-draft');
    const s = teamSources(port);
    const season = world.date.seasonYear;

    // Draft room: the board before the draft, list moves only.
    const room = s.draftRoom!;
    const v0 = room.view()!;
    expect(v0.myList).toEqual([]);
    const say = y.offseason.authority(world, seat, null, 'final_say_draft');
    expect(v0.authority.authority).toBe(say);
    const [a, b] = [v0.board[v0.board.length - 1]!.personId, v0.board[v0.board.length - 2]!.personId];
    room.dispatch({ kind: 'list', personId: a, at: 0 });
    room.dispatch({ kind: 'list', personId: b, at: 0 });
    room.dispatch({ kind: 'pick', personId: a }); // ignored before the draft (OD-01)
    expect(y.offseason.list('draft', season)).toEqual([b, a]);
    const v1 = room.view()!;
    expect(v1.myList).toEqual([b, a]);
    expect(v1.board.slice(0, 2).map((l) => l.personId)).toEqual([b, a]);
    const roomHtml = renderToStaticMarkup(createElement(Shell, { initialPath: '/team/draft', routes: { 'team.draft': draftRoomRoute(room) } }));
    expect(roomHtml).toContain('data-draft="before"');
    expect(roomHtml).not.toContain('role="timer"');
    if (say !== 'delegated') expect(roomHtml).toContain(`data-list-off="${a}"`);
    room.dispatch({ kind: 'list', personId: b, at: null });
    expect(y.offseason.list('draft', season)).toEqual([a]);

    // Free agency: the market of the window (tag window first); the signing list stays as the fallback.
    const fa = s.freeAgency!;
    expect(fa.view()!.phase).toBe('before_window');
    const sv = fa.signings!()!;
    expect(sv.season).toBe(season);
    expect(sv.market.length).toBeGreaterThan(0);
    // Pending free agents of other clubs show with the club that may still keep them (C8.1.1); none of the seat's own.
    const pending = turnover.pendingFreeAgents(world, y.turnoverBinding);
    expect(sv.market.some((m) => m.pendingFrom !== null)).toBe(true);
    for (const m of sv.market) if (m.pendingFrom !== null) expect(pending.find((p) => p.personId === m.personId)?.teamId).not.toBe(seat);
    const target = sv.market[0]!.personId;
    fa.dispatchSigning!({ kind: 'list', personId: target, at: 0 });
    expect(y.offseason.list('signings', season)).toEqual([target]);
    expect(fa.signings!()!.list.map((l) => l.personId)).toEqual([target]);
    const faHtml = renderToStaticMarkup(createElement(Shell, { initialPath: '/team/free-agency', routes: { 'team.free_agency': freeAgencyRoute(fa) } }));
    expect(faHtml).toContain('data-phase="before_window"');

    // The lists reach the world's front office for the seat club, and the first step closes the window.
    expect(y.offseason.boards(world, seat, null)?.draft?.order ?? []).toEqual(say === 'delegated' ? [] : [a]);
    y.delegateWeek();
    expect(y.offseasonOpen).toBe(false);
    expect(room.view()).toBeNull();
    expect(fa.signings!()).toBeNull();
  }, 900_000);

  it('"Go to camp" runs the moves with his lists and holds every club at up to 90 until the first step cuts to 53', () => {
    const app = trimmedApp();
    const setup = generation.createSetup({
      seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
      eraProgression: false, firstSeasonYear: 2026,
    });
    const world = loop.createWorld({ setup, content: app.content, names: app.names, ...newgame.worldLogInput() });
    const seat = world.teams.find((t) => turnover.levelOfTeam(world, t.id) === 'pro')!.id;
    const y = play.CareerYear.start({ world, content: CONTENT, seatTeamId: seat, games: doubleGames, resolver: 'reference', worldContent: app });
    const port = (): ReturnType<typeof startCareerSeason> => startCareerSeason(CONTENT, {
      level: y.level, ruleSetId: y.ruleSetId, seasonYear: y.season.options.seasonYear, seedHex: y.season.options.seedHex,
      seat: { world: y.world, teamId: y.seatTeamId }, live: { world: y.world, userPersonId: null }, year: y,
    }, { resolve: resolverFor(DEFAULT_KEYMAP.bindings), bindings: DEFAULT_KEYMAP.bindings });
    while (y.delegateWeek()) { /* the staff runs the season */ }
    y.runOffseason();
    expect(renderToStaticMarkup(createElement(CareerRoot, { port: port() }))).toContain('data-go-camp');
    expect(y.campOpen).toBe(false);

    const pro = world.teams.filter((t) => turnover.levelOfTeam(world, t.id) === 'pro' && loop.isActive(world, t.id)).map((t) => t.id);
    const limit = turnover.specOf(y.turnoverBinding, world, seat).rosterLimit;
    // What the button does: the offseason moves run now, before any game, and camp opens.
    expect(y.openCamp()).toBe(true);
    expect(y.openCamp()).toBe(false);
    expect(y.campOpen).toBe(true);
    expect(y.offseasonOpen).toBe(false);
    const camp = pro.map((id) => loop.activeRoster(world, id).length);
    expect(Math.max(...camp)).toBeGreaterThan(limit);
    expect(Math.max(...camp)).toBeLessThanOrEqual(90);
    const office = renderToStaticMarkup(createElement(CareerRoot, { port: port() }));
    expect(office).toContain('data-camp-open');
    expect(office).not.toContain('data-offseason-window');

    // The first step cuts every club to the limit before the week's games.
    y.delegateWeek();
    expect(y.campOpen).toBe(false);
    for (const id of pro) expect(loop.activeRoster(world, id).length).toBeLessThanOrEqual(limit);
  }, 900_000);
});
