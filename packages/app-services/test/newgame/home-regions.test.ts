// People's home regions are state codes, so recruiting areas cover real prospects (bug: every newcomer was
// from the literal region 'region' and founding people from a broad region such as great_lakes, so no area
// piece, a state code, ever covered a prospect). Newcomers draw their state from the G-18 hometowns shares;
// founding people are from the state of their team's reference location; programs recruit from that state too.
import { describe, it, expect } from 'vitest';
import { recruiting as lrec } from '@gm/league';
import { generation, loop, recruiting as wrec, turnover } from '@gm/world';
import { world as worldContent } from '@gm/football-content';
import { stream } from '@gm/engine-core';
import { appWorldContent, type AppWorldContent } from '../../src/newgame/content.ts';
import { bindSystems } from '../../src/newgame/binding.ts';
import { worldLogInput } from '../../src/newgame/event-types.ts';

/** TEST DOUBLE for the world's own games (not a result model): home wins by a point, so the loop has rows. */
const doubleGames: loop.GamePort = () => ({ homePoints: 1, awayPoints: 0, passPlays: 0, runPlays: 0 });

const SEED = { hi: 0x7e57, lo: 0x1 } as const;
const STATES = new Set(Object.keys((worldContent.RAW_WORLD_CONTENT.hometowns as { states: Record<string, unknown> }).states));

const setupOf = () => generation.createSetup({
  seedHex: '00000000c0ffee01', size: 'small', historySeasons: 1, packs: [], careerCurveDial: null, rulebookEra: 'era:2026',
  eraProgression: false, firstSeasonYear: 2026,
});

/** The app's content cut to 8 pro clubs and one conference of schools (the world tests' `trimmed`). */
function trimmedApp(schools: number): AppWorldContent {
  const app = appWorldContent();
  const c = app.content;
  const clubs = c.pro.league.clubs.slice(0, 8);
  const clubIds = new Set(clubs.map((x) => x.id));
  const conf = c.college.conferences[0]!;
  const schoolIds = new Set(conf.memberIds.slice(0, schools));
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

describe('home regions are states (recruiting areas cover prospects)', () => {
  it('draws newcomers by the hometowns shares', () => {
    const raw = worldContent.RAW_WORLD_CONTENT as unknown as generation.RawContent;
    const table = raw.hometowns.states as Record<string, { players: number }>;
    const total = Object.values(table).reduce((a, t) => a + t.players, 0);
    const draw = generation.makeHomeStateSource(raw);
    const n = 20_000;
    const counts = new Map<string, number>();
    for (let i = 0; i < n; i++) { const st = draw(stream(SEED, 'test.home_state', [i])); counts.set(st, (counts.get(st) ?? 0) + 1); }
    for (const k of counts.keys()) expect(STATES.has(k)).toBe(true);
    // The biggest states land near their roster shares (TX about 0.12, FL about 0.10 of players with a known home).
    for (const k of ['TX', 'FL', 'CA', 'GA']) expect(Math.abs(counts.get(k)! / n - table[k]!.players / total)).toBeLessThan(0.01);
  });

  it('gives founding people their team state and covers most of a class with areas', () => {
    const app = trimmedApp(6);
    const world = loop.createWorld({ setup: setupOf(), content: app.content, names: app.names, ...worldLogInput() });
    const founders = [...world.people.values()];
    expect(founders.length).toBeGreaterThan(0);
    expect(founders.every((p) => STATES.has(p.life!.homeRegion))).toBe(true);

    const pre = bindSystems(world, { games: doubleGames, recruiting: true, content: app });
    while (world.week < pre.schedule.weeksInSeason(world)) loop.runWeek(world, pre.systems);
    loop.runSeasonPoint(world, pre.systems);
    for (let i = 0; i < 6; i++) loop.runWeek(world, pre.systems);

    const r = wrec.recruitingOf(world);
    const prospects = Object.values(r.state.prospects).filter((p) => r.classes.includes(p.classYear));
    expect(prospects.length).toBeGreaterThan(100);
    const inStates = prospects.filter((p) => STATES.has(p.region)).length / prospects.length;
    const colleges = world.teams.filter((t) => loop.isActive(world, t.id) && turnover.levelOfTeam(world, t.id) === 'college').map((t) => t.id);
    const covered = prospects.filter((p) => colleges.some((t) => lrec.areaRecruiter(r.state, t, p) !== null)).length / prospects.length;
    expect(colleges.every((t) => r.state.areas?.[t])).toBe(true);
    expect(inStates).toBe(1);
    // Six programs' areas cover 62% of this class (0% before the fix): each staff covers about a dozen states,
    // the home state and the strongest away states by pull.
    expect(covered).toBeGreaterThan(0.5);
  }, 600_000);
});
